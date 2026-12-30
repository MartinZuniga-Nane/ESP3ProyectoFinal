// Red del cliente (E1-RF-08, E1-RF-10): WebSocket a /ws, token guardado y resume tras un corte.
// No contiene reglas del juego.
import { applyServerMessage, store } from './state.ts';

const STORAGE_KEY = 'c4.session';

interface Saved {
  room: string;
  token: string;
  nick: string;
}

function loadSaved(): Saved | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw === null) return null;
    const v: unknown = JSON.parse(raw);
    if (v === null || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    if (typeof o.room !== 'string' || typeof o.token !== 'string' || typeof o.nick !== 'string') return null;
    return { room: o.room, token: o.token, nick: o.nick };
  } catch {
    return null;
  }
}

function save(s: Saved): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // Sin almacenamiento: no habra resume tras recargar, pero el juego sigue.
  }
}

function clearSaved(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nada que limpiar.
  }
}

// URL relativa al origen de la pagina; sin hosts externos (E1-RNF-03).
function wsUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return proto + '//' + location.host + '/ws';
}

export class Net {
  private ws: WebSocket | null = null;
  private queue: object[] = [];
  private attempts = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private resuming = false;

  // Al cargar la pagina: si hay token guardado, intenta reanudar.
  start(): void {
    if (loadSaved() !== null) this.ensure();
  }

  create(nick: string): void {
    clearSaved();
    this.send({ type: 'create', nick });
  }

  join(room: string, nick: string): void {
    clearSaved();
    this.send({ type: 'join', room, nick });
  }

  move(room: string, col: number): void {
    this.send({ type: 'move', room, col });
  }

  rematch(room: string): void {
    this.send({ type: 'rematch', room });
  }

  private send(msg: object): void {
    const ws = this.ws;
    if (ws !== null && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
      return;
    }
    this.queue.push(msg);
    this.ensure();
  }

  private ensure(): void {
    const ws = this.ws;
    if (ws !== null && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.connect();
  }

  private connect(): void {
    store.setConnection('connecting');
    const ws = new WebSocket(wsUrl());
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (this.ws !== ws) return;
      this.attempts = 0;
      store.setConnection('open');
      this.onOpen(ws);
    });

    ws.addEventListener('message', (ev: MessageEvent) => {
      if (this.ws !== ws || typeof ev.data !== 'string') return;
      let data: unknown;
      try {
        data = JSON.parse(ev.data);
      } catch {
        return;
      }
      const kind = applyServerMessage(data);
      if (kind === 'session') {
        this.resuming = false;
        const s = store.get().session;
        if (s !== null) save({ room: s.room, token: s.token, nick: s.nick });
      } else if (kind === 'error' && this.resuming) {
        // El resume fue rechazado (sala o token desconocidos): se vuelve al lobby.
        this.resuming = false;
        clearSaved();
        store.clearRoom();
      }
    });

    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.resuming = false;
      store.setConnection('closed');
      this.scheduleReconnect();
    });

    ws.addEventListener('error', () => {
      // 'close' llega a continuacion y gestiona la reconexion.
    });
  }

  private onOpen(ws: WebSocket): void {
    if (this.queue.length > 0) {
      const pending = this.queue;
      this.queue = [];
      for (const m of pending) ws.send(JSON.stringify(m));
      return;
    }
    // E1-RF-08: tras un corte, resume con el token guardado dentro de la ventana.
    const saved = loadSaved();
    if (saved !== null) {
      this.resuming = true;
      ws.send(JSON.stringify({ type: 'resume', room: saved.room, token: saved.token }));
    }
  }

  private scheduleReconnect(): void {
    if (this.timer !== null) return;
    if (loadSaved() === null && this.queue.length === 0) return;
    const delay = Math.min(500 * 2 ** this.attempts, 5000);
    this.attempts += 1;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.ensure();
    }, delay);
  }
}

export const net = new Net();
