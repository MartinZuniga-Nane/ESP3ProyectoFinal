// Red del cliente: WebSocket /ws, token de session y resume automático (E1-RF-08, E1-RF-10).
// Los plazos de aquí son solo de interfaz (reintentos); el plazo real lo decide el servidor.
import { parseServerMessage } from './state.ts';
import type { ServerMessage, Store } from './state.ts';

export type ClientMessage =
  | { type: 'create'; nick: string }
  | { type: 'join'; room: string; nick: string }
  | { type: 'move'; room: string; col: number }
  | { type: 'resume'; room: string; token: string }
  | { type: 'rematch'; room: string };

export interface NetHandlers {
  onMessage(msg: ServerMessage): void;
  // false cuando se pierde la conexión con una sesión activa; true al recuperar el socket.
  onConnection(up: boolean): void;
  // Se agotaron los reintentos o el servidor rechazó el resume.
  onGiveUp(): void;
}

const RETRY_MS = 1000; // un intento por segundo, muy por debajo del límite de 10 msg/s
const GIVE_UP_MS = 70_000; // algo más que la ventana de reconexión del servidor

function wsUrl(): string {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return scheme + '//' + location.host + '/ws';
}

export class Net {
  private ws: WebSocket | null = null;
  private readonly store: Store;
  private readonly handlers: NetHandlers;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private lostAt: number | null = null;
  private first: ClientMessage | null = null;
  private resuming = false;
  private closedByUser = false;

  constructor(store: Store, handlers: NetHandlers) {
    this.store = store;
    this.handlers = handlers;
  }

  get isOpen(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  // Abre el socket. `first` (create/join) se envía al abrir; sin él, si hay sesión guardada, se envía resume.
  connect(first?: ClientMessage): void {
    if (this.ws) return;
    this.closedByUser = false;
    this.first = first ?? null;
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const ws = new WebSocket(wsUrl());
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.handlers.onConnection(true);
      if (this.first) {
        const msg = this.first;
        this.first = null;
        ws.send(JSON.stringify(msg));
      } else if (this.store.session) {
        this.resuming = true;
        ws.send(JSON.stringify({ type: 'resume', room: this.store.session.room, token: this.store.session.token }));
      }
    };

    ws.onmessage = (ev: MessageEvent) => {
      if (this.ws !== ws || typeof ev.data !== 'string') return;
      const msg = parseServerMessage(ev.data);
      if (!msg) return;
      if (msg.type === 'session') {
        this.resuming = false;
        this.lostAt = null;
        this.store.setSession(msg);
      } else if (msg.type === 'state') {
        this.store.setState(msg);
      } else if (this.resuming) {
        // El servidor no reconoce la sesión (sala o token): no tiene sentido seguir reintentando.
        this.resuming = false;
        this.closedByUser = true;
        this.store.clear();
        ws.close();
        this.handlers.onMessage(msg);
        this.handlers.onGiveUp();
        return;
      }
      this.handlers.onMessage(msg);
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.resuming = false;
      if (this.closedByUser) return;
      if (this.lostAt === null) this.lostAt = Date.now();
      this.handlers.onConnection(false);
      if (!this.store.session) return;
      if (Date.now() - this.lostAt >= GIVE_UP_MS) {
        this.lostAt = null;
        this.handlers.onGiveUp();
        return;
      }
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        this.connect();
      }, RETRY_MS);
    };

    ws.onerror = () => {
      // El evento close posterior gestiona el reintento.
    };
  }

  // Envía un mensaje si el socket está abierto; devuelve false si no se pudo.
  send(msg: ClientMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  create(nick: string): void {
    this.startWith({ type: 'create', nick });
  }

  join(room: string, nick: string): void {
    this.startWith({ type: 'join', room, nick });
  }

  move(room: string, col: number): boolean {
    return this.send({ type: 'move', room, col });
  }

  rematch(room: string): boolean {
    return this.send({ type: 'rematch', room });
  }

  // Sale de la sala: cierra el socket y olvida la sesión.
  leave(): void {
    this.closedByUser = true;
    this.first = null;
    this.resuming = false;
    this.lostAt = null;
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.store.clear();
  }

  // Reutiliza el socket abierto o abre uno nuevo enviando `msg` al conectar.
  private startWith(msg: ClientMessage): void {
    if (this.isOpen) {
      this.send(msg);
      return;
    }
    if (this.ws) return; // conexión en curso
    this.connect(msg);
  }
}
