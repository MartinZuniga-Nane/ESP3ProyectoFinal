// Red del cliente (E1-RF-08, E1-RF-10): WebSocket al mismo host, mensajes del contrato y
// reconexión con el token de sesión guardado en sessionStorage.
// No calcula reglas: lo que llega del servidor pasa tal cual al store (state.ts).
import { parseServerMessage } from './state.ts';
import type { Role, ServerMessage, SessionMessage, Store } from './state.ts';

// Ruta del WebSocket del servidor (product_contract).
export const WS_PATH = '/ws';
// E1-RF-08: ventana de reconexión fijada por la SPEC (60 s, clarify D-01). Decide el servidor;
// en el cliente solo alimenta la cuenta atrás del toast 'Reconectando…'.
export const RECONNECT_WINDOW_MS = 60000;
// Reintentos con espera exponencial acotada (muy por debajo del límite de E1-RNF-02).
const RETRY_BASE_MS = 500;
const RETRY_MAX_MS = 4000;
// Mensajes pendientes mientras el socket no está abierto.
const MAX_QUEUE = 8;
const STORAGE_KEY = 'cuatro-en-linea.session';
const TOKEN_PATTERN = /^[0-9a-f]{32}$/;
// Errores que indican que la sesión guardada ya no sirve (resume o re-entrada rechazados).
const RESTORE_FAILURES: readonly string[] = ['invalid_message', 'room_full', 'nick_invalid'];

export interface SavedSession {
  room: string;
  token: string;
  role: Role;
  nick: string;
}

// Mensajes cliente → servidor del contrato.
export type ClientMessage =
  | { type: 'create'; nick: string }
  | { type: 'join'; room: string; nick: string }
  | { type: 'move'; room: string; col: number }
  | { type: 'resume'; room: string; token: string }
  | { type: 'rematch'; room: string };

export interface Net {
  // Abre la conexión; si hay sesión guardada (p. ej. tras recargar) intenta recuperarla.
  start(): void;
  create(nick: string): void;
  join(room: string, nick: string): void;
  // false si todavía no hay sala.
  move(col: number): boolean;
  rematch(): boolean;
  // Olvida la sesión y vuelve al lobby con una conexión nueva.
  leave(): void;
}

// ws://<host>/ws relativo al host de la página (wss si la página llegó cifrada).
export function wsUrl(loc: Location = location): string {
  const scheme = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  return scheme + '//' + loc.host + WS_PATH;
}

function isRole(value: unknown): value is Role {
  return value === 'R' || value === 'A' || value === 'spectator';
}

// E1-RF-08: {room, token} (más rol y apodo) persisten en sessionStorage de la pestaña.
export function loadSession(): SavedSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw === null) return null;
    const data: unknown = JSON.parse(raw);
    if (typeof data !== 'object' || data === null) return null;
    const { room, token, role, nick } = data as Record<string, unknown>;
    if (typeof room !== 'string' || typeof token !== 'string' || typeof nick !== 'string') return null;
    if (!TOKEN_PATTERN.test(token) || !isRole(role)) return null;
    return { room, token, role, nick };
  } catch {
    return null;
  }
}

function saveSession(session: SessionMessage): void {
  const saved: SavedSession = {
    room: session.room,
    token: session.token,
    role: session.role,
    nick: session.nick,
  };
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // Sin almacenamiento disponible: no habrá reanudación tras recargar la página.
  }
}

export function clearSession(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignorado: no hay nada que borrar.
  }
}

export function createNet(store: Store, now: () => number = () => Date.now()): Net {
  let ws: WebSocket | null = null;
  let queue: string[] = [];
  let attempts = 0;
  let retryScheduled = false;
  // E1-RF-08: al reabrir el socket se intenta recuperar la sesión guardada.
  let wantRestore = false;
  let restorePending = false;
  // Instante del primer corte sin recuperar (base de la cuenta atrás).
  let droppedAt: number | null = null;

  function deadline(saved: SavedSession | null): number | null {
    if (saved === null || saved.role === 'spectator' || droppedAt === null) return null;
    return droppedAt + RECONNECT_WINDOW_MS;
  }

  function scheduleRetry(): void {
    if (retryScheduled) return;
    retryScheduled = true;
    const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempts);
    attempts++;
    setTimeout(() => {
      retryScheduled = false;
      connect();
    }, delay);
  }

  // Envía resume (jugador) o vuelve a entrar con su apodo (espectador, sin plaza reservada).
  function restore(socket: WebSocket): void {
    const saved = wantRestore ? loadSession() : null;
    if (saved === null) return;
    restorePending = true;
    const message: ClientMessage =
      saved.role === 'spectator'
        ? { type: 'join', room: saved.room, nick: saved.nick }
        : { type: 'resume', room: saved.room, token: saved.token };
    socket.send(JSON.stringify(message));
  }

  function flush(socket: WebSocket): void {
    const pending = queue;
    queue = [];
    for (const text of pending) socket.send(text);
  }

  function onSession(message: SessionMessage): void {
    saveSession(message);
    wantRestore = true;
    restorePending = false;
    droppedAt = null;
    store.receive(message);
    store.setConnection('open', null);
  }

  function onServerMessage(message: ServerMessage): void {
    if (message.type === 'session') {
      onSession(message);
      return;
    }
    if (message.type === 'error' && restorePending && RESTORE_FAILURES.includes(message.code)) {
      // E1-RF-08: reanudación rechazada (p. ej. pasado el plazo la partida acabó por abandono).
      restorePending = false;
      wantRestore = false;
      droppedAt = null;
      clearSession();
      store.receive(message);
      store.expireSession();
      return;
    }
    store.receive(message);
  }

  // E1-RF-08: corte de conexión → toast con cuenta atrás y reintentos.
  function onDrop(): void {
    const saved = wantRestore ? loadSession() : null;
    restorePending = false;
    if (saved !== null && saved.role !== 'spectator' && droppedAt === null) droppedAt = now();
    store.setConnection(saved !== null ? 'reconnecting' : 'connecting', deadline(saved));
    scheduleRetry();
  }

  function connect(): void {
    if (ws !== null && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) {
      return;
    }
    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl());
    } catch {
      scheduleRetry();
      return;
    }
    ws = socket;
    socket.addEventListener('open', () => {
      if (ws !== socket) return;
      attempts = 0;
      // El resume va antes que cualquier mensaje en cola: el servidor procesa en orden.
      restore(socket);
      store.setConnection('open', restorePending ? store.snapshot().reconnectDeadline : null);
      flush(socket);
    });
    socket.addEventListener('message', (event: MessageEvent) => {
      if (ws !== socket || typeof event.data !== 'string') return;
      const message = parseServerMessage(event.data);
      if (message !== null) onServerMessage(message);
    });
    socket.addEventListener('close', () => {
      if (ws !== socket) return;
      ws = null;
      onDrop();
    });
  }

  function send(message: ClientMessage): void {
    const text = JSON.stringify(message);
    if (ws !== null && ws.readyState === WebSocket.OPEN) {
      ws.send(text);
      return;
    }
    if (queue.length < MAX_QUEUE) queue.push(text);
    connect();
  }

  function currentRoom(): string | null {
    const session = store.snapshot().session;
    return session === null ? null : session.room;
  }

  return {
    start(): void {
      wantRestore = loadSession() !== null;
      store.setConnection('connecting', null);
      connect();
    },
    create(nick: string): void {
      send({ type: 'create', nick });
    },
    join(room: string, nick: string): void {
      send({ type: 'join', room: room.trim().toUpperCase(), nick });
    },
    move(col: number): boolean {
      const room = currentRoom();
      if (room === null) return false;
      send({ type: 'move', room, col });
      return true;
    },
    rematch(): boolean {
      const room = currentRoom();
      if (room === null) return false;
      send({ type: 'rematch', room });
      store.markRematchSent();
      return true;
    },
    leave(): void {
      wantRestore = false;
      restorePending = false;
      droppedAt = null;
      queue = [];
      clearSession();
      store.reset();
      const old = ws;
      ws = null;
      if (old !== null) old.close();
      store.setConnection('connecting', null);
      connect();
    },
  };
}
