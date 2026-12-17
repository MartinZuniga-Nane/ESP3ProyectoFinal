// Red del cliente (E1-RF-08, E1-RF-10): un único WebSocket a /ws del mismo origen.
// Envía create, join, move y rematch; guarda {room,token} del último session y, si la conexión
// se cae, reintenta con resume{room,token} exponiendo la cuenta atrás de la ventana de la SPEC.
// No calcula reglas: cualquier jugada se envía y el servidor decide (product_contract).
import { parseServerMessage } from "./state.ts";
import type { Role, ServerMessage, Store } from "./state.ts";

/** E1-RF-08 (SPEC, clarify D-01): ventana de reconexión de 60 s. */
export const RECONNECT_WINDOW_MS = 60_000;
/** Espera entre reintentos de conexión (escalonada, sin superar el límite de tasa E1-RNF-02). */
const RETRY_DELAYS_MS: readonly number[] = [300, 1000, 2000, 3000, 5000];
/** Cadencia con la que se refresca la cuenta atrás visible. */
const COUNTDOWN_TICK_MS = 250;
/** Mensajes create/join que se guardan mientras el socket aún no está abierto. */
const MAX_OUTBOX = 8;
const STORAGE_KEY = "c4.session";
/** Cierre con el que el servidor sustituye esta conexión por otra con el mismo token. */
const CLOSE_SESSION_REPLACED = 4000;

export type NetPhase = "connecting" | "open" | "reconnecting";
/** Motivo por el que se perdió la sesión anterior. */
export type LostReason = "expired" | "rejected" | "replaced";

export interface NetStatus {
  phase: NetPhase;
  /** Milisegundos que quedan de la ventana de reconexión; null si no hay cuenta atrás. */
  remainingMs: number | null;
  /** Se limpia al crear o unirse de nuevo, o al recuperar la sesión. */
  lost: LostReason | null;
}

/** Datos del último session recibido. */
export interface Credentials {
  room: string;
  token: string;
  role: Role;
  nick: string;
}

export type StatusListener = (s: NetStatus) => void;

export interface Net {
  status(): NetStatus;
  credentials(): Credentials | null;
  onStatus(fn: StatusListener): () => void;
  /** Cada envío devuelve false si no se pudo enviar ni encolar. */
  create(nick: string): boolean;
  join(room: string, nick: string): boolean;
  move(col: number): boolean;
  rematch(): boolean;
  /** Olvida la sesión, vacía el almacén y abre una conexión nueva (volver al lobby). */
  leave(): void;
}

export interface NetOptions {
  /** Por defecto ws(s)://location.host/ws. */
  url?: string;
  /** Por defecto sessionStorage (permite resume tras recargar); null desactiva la persistencia. */
  storage?: Storage | null;
}

/** URL del WebSocket en el mismo origen: nunca un host externo (E1-RNF-03). */
export function wsUrlFor(loc: { protocol: string; host: string }): string {
  const scheme = loc.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${loc.host}/ws`;
}

function defaultStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function isRole(v: unknown): v is Role {
  return v === "R" || v === "A" || v === "spectator";
}

function loadCredentials(storage: Storage | null): Credentials | null {
  if (storage === null) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) return null;
    const data: unknown = JSON.parse(raw);
    if (typeof data !== "object" || data === null) return null;
    const { room, token, role, nick } = data as Record<string, unknown>;
    if (typeof room !== "string" || typeof token !== "string" || typeof nick !== "string" || !isRole(role)) {
      return null;
    }
    return { room, token, role, nick };
  } catch {
    return null;
  }
}

/** Abre la conexión y la mantiene viva. Todo mensaje válido del servidor va a `store.apply`. */
export function createNet(store: Store, opts: NetOptions = {}): Net {
  const url = opts.url ?? wsUrlFor(window.location);
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  let creds: Credentials | null = loadCredentials(storage);
  let ws: WebSocket | null = null;
  let phase: NetPhase = "connecting";
  let lost: LostReason | null = null;
  /** Fin local de la ventana de reconexión (Date.now, solo presentación). */
  let deadline: number | null = null;
  let attempt = 0;
  /** true mientras esperamos la respuesta a resume (o join de espectador) tras reconectar. */
  let restoring = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let countdownTimer: ReturnType<typeof setInterval> | null = null;
  const outbox: string[] = [];
  const listeners = new Set<StatusListener>();

  const status = (): NetStatus => ({
    phase,
    remainingMs: deadline === null ? null : Math.max(0, deadline - Date.now()),
    lost,
  });

  const emit = (): void => {
    const s = status();
    for (const fn of [...listeners]) {
      try {
        fn(s);
      } catch (err: unknown) {
        console.error("error en suscriptor de red:", err);
      }
    }
  };

  const saveCreds = (c: Credentials | null): void => {
    creds = c;
    if (storage === null) return;
    try {
      if (c === null) storage.removeItem(STORAGE_KEY);
      else storage.setItem(STORAGE_KEY, JSON.stringify(c));
    } catch {
      // Almacenamiento no disponible: la sesión vive solo en memoria.
    }
  };

  const isOpen = (): boolean => ws !== null && ws.readyState === WebSocket.OPEN;

  const stopCountdown = (): void => {
    if (countdownTimer !== null) clearInterval(countdownTimer);
    countdownTimer = null;
    deadline = null;
  };

  const flush = (): void => {
    if (ws === null || !isOpen() || restoring) return;
    const pending = outbox.splice(0, outbox.length);
    for (const text of pending) ws.send(text);
  };

  /** La sesión anterior ya no se puede recuperar: se olvida el token. */
  const expire = (reason: LostReason): void => {
    saveCreds(null);
    stopCountdown();
    restoring = false;
    lost = reason;
    phase = isOpen() ? "open" : "connecting";
    emit();
    flush();
  };

  const onCountdown = (): void => {
    // E1-RF-08: vencida la ventana sin haber podido reenviar resume, la sesión se da por perdida.
    if (deadline !== null && Date.now() >= deadline && !restoring) {
      expire("expired");
      return;
    }
    emit();
  };

  const startCountdown = (): void => {
    if (deadline === null) deadline = Date.now() + RECONNECT_WINDOW_MS;
    if (countdownTimer === null) countdownTimer = setInterval(onCountdown, COUNTDOWN_TICK_MS);
  };

  const scheduleRetry = (): void => {
    if (retryTimer !== null) return;
    const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
    attempt++;
    retryTimer = setTimeout(connect, delay);
  };

  const restored = (): void => {
    restoring = false;
    stopCountdown();
    lost = null;
    phase = "open";
    emit();
    flush();
  };

  const onOpen = (sock: WebSocket): void => {
    if (ws !== sock) return;
    attempt = 0;
    if (creds !== null) {
      // E1-RF-08: los jugadores reanudan con su token; un espectador vuelve a entrar con su apodo.
      restoring = true;
      phase = "reconnecting";
      const msg =
        creds.role === "spectator"
          ? { type: "join", room: creds.room, nick: creds.nick }
          : { type: "resume", room: creds.room, token: creds.token };
      sock.send(JSON.stringify(msg));
      emit();
      return;
    }
    phase = "open";
    emit();
    flush();
  };

  const onMessage = (sock: WebSocket, ev: MessageEvent): void => {
    if (ws !== sock || typeof ev.data !== "string") return;
    const msg: ServerMessage | null = parseServerMessage(ev.data);
    if (msg === null) {
      console.warn("mensaje del servidor con forma desconocida");
      return;
    }
    if (msg.type === "session") {
      saveCreds({ room: msg.room, token: msg.token, role: msg.role, nick: msg.nick });
      store.apply(msg);
      if (restoring) restored();
      else if (lost !== null) {
        lost = null;
        emit();
      }
      return;
    }
    if (restoring && msg.type === "error") {
      // El servidor rechazó resume (plazo vencido o token desconocido) o el join del espectador.
      const late = deadline !== null && Date.now() >= deadline;
      expire(late ? "expired" : "rejected");
      return;
    }
    store.apply(msg);
  };

  const onClose = (sock: WebSocket, ev: CloseEvent): void => {
    if (ws !== sock) return;
    ws = null;
    restoring = false;
    if (ev.code === CLOSE_SESSION_REPLACED) {
      // Otra pestaña recuperó esta sesión: no se intenta robarla de vuelta.
      saveCreds(null);
      stopCountdown();
      lost = "replaced";
      phase = "connecting";
    } else if (creds !== null) {
      // E1-RF-08: cuenta atrás visible mientras se reintenta con resume.
      phase = "reconnecting";
      startCountdown();
    } else {
      phase = "connecting";
    }
    emit();
    scheduleRetry();
  };

  function connect(): void {
    retryTimer = null;
    if (creds !== null && deadline !== null && Date.now() >= deadline) expire("expired");
    let sock: WebSocket;
    try {
      sock = new WebSocket(url);
    } catch (err: unknown) {
      console.error("no se pudo abrir el WebSocket:", err);
      scheduleRetry();
      return;
    }
    ws = sock;
    sock.addEventListener("open", () => onOpen(sock));
    sock.addEventListener("message", (ev: MessageEvent) => onMessage(sock, ev));
    sock.addEventListener("close", (ev: CloseEvent) => onClose(sock, ev));
  }

  /** Envía ahora; si `queue` y el socket no está listo, lo guarda para cuando abra. */
  const send = (obj: object, queue: boolean): boolean => {
    const text = JSON.stringify(obj);
    if (ws !== null && isOpen() && !restoring) {
      ws.send(text);
      return true;
    }
    if (queue && outbox.length < MAX_OUTBOX) {
      outbox.push(text);
      return true;
    }
    return false;
  };

  connect();

  return {
    status,
    credentials: (): Credentials | null => (creds === null ? null : { ...creds }),
    onStatus(fn: StatusListener): () => void {
      listeners.add(fn);
      return (): void => {
        listeners.delete(fn);
      };
    },
    create(nick: string): boolean {
      lost = null;
      return send({ type: "create", nick }, true);
    },
    join(room: string, nick: string): boolean {
      lost = null;
      return send({ type: "join", room: room.trim().toUpperCase(), nick }, true);
    },
    move(col: number): boolean {
      // Sin validar reglas: el servidor responde invalid_column, column_full, etc. (E1-RF-04).
      if (creds === null) return false;
      return send({ type: "move", room: creds.room, col }, false);
    },
    rematch(): boolean {
      if (creds === null) return false;
      return send({ type: "rematch", room: creds.room }, false);
    },
    leave(): void {
      saveCreds(null);
      stopCountdown();
      restoring = false;
      lost = null;
      outbox.length = 0;
      if (retryTimer !== null) clearTimeout(retryTimer);
      retryTimer = null;
      const old = ws;
      ws = null;
      if (old !== null) old.close(1000, "leave");
      store.reset();
      phase = "connecting";
      emit();
      connect();
    },
  };
}
