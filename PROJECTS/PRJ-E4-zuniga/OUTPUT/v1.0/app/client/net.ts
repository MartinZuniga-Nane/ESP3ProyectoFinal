// Network: WebSocket on /ws, session token storage and resume within the 60 s window. (Ex-E4-RF-07, RF-08)
import { RECONNECT_WINDOW_MS, parseServerMessage } from './state.ts';
import type { Store } from './state.ts';

const STORAGE_KEY = 'reversi.session';
const RETRY_MS = 1000;

interface SavedSession {
  room: string;
  token: string;
}

function loadSaved(): SavedSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw === null) return null;
    const data: unknown = JSON.parse(raw);
    if (typeof data === 'object' && data !== null) {
      const rec = data as Record<string, unknown>;
      if (typeof rec.room === 'string' && typeof rec.token === 'string') {
        return { room: rec.room, token: rec.token };
      }
    }
  } catch {
    // storage unavailable or corrupt: behave as if there were no session
  }
  return null;
}

function saveSession(value: SavedSession): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // ignore
  }
}

function clearSaved(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export class Net {
  readonly store: Store;
  private ws: WebSocket | null = null;
  private opening: Promise<boolean> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  // Epoch ms when the reconnection window ends; null while not reconnecting.
  private deadline: number | null = null;
  private resuming = false;
  private closedByUser = false;

  constructor(store: Store) {
    this.store = store;
  }

  private url(): string {
    return new URL('/ws', location.href).href.replace(/^http/, 'ws');
  }

  private open(): Promise<boolean> {
    if (this.ws !== null && this.ws.readyState === WebSocket.OPEN) return Promise.resolve(true);
    if (this.opening !== null) return this.opening;
    this.closedByUser = false;
    if (this.deadline === null) this.store.setConnection('connecting');
    this.opening = new Promise<boolean>((resolve) => {
      let socket: WebSocket;
      try {
        socket = new WebSocket(this.url());
      } catch {
        this.opening = null;
        resolve(false);
        this.onClose();
        return;
      }
      this.ws = socket;
      socket.addEventListener('open', () => {
        this.opening = null;
        this.onOpen();
        resolve(true);
      });
      socket.addEventListener('message', (ev: MessageEvent) => this.onMessage(ev.data));
      socket.addEventListener('close', () => {
        if (this.ws === socket) this.ws = null;
        if (this.opening !== null) {
          this.opening = null;
          resolve(false);
        }
        this.onClose();
      });
      socket.addEventListener('error', () => {
        // the close event follows and drives the retry logic
      });
    });
    return this.opening;
  }

  private onOpen(): void {
    this.store.setConnection('open');
    // Reconnecting after a drop (or a page reload): re-bind the seat with the saved token.
    if (this.deadline !== null) {
      const saved = loadSaved();
      if (saved !== null) {
        this.resuming = true;
        this.sendRaw({ type: 'resume', room: saved.room, token: saved.token });
      }
    }
  }

  private onMessage(data: unknown): void {
    const msg = parseServerMessage(data);
    if (msg === null) return;
    if (msg.type === 'session') {
      if (msg.role !== 'spectator') saveSession({ room: msg.room, token: msg.token });
      else clearSaved();
      this.deadline = null;
      this.resuming = false;
      this.store.apply(msg);
      return;
    }
    if (msg.type === 'error' && this.resuming) {
      // The seat cannot be recovered (token unknown or room gone).
      this.resuming = false;
      this.deadline = null;
      clearSaved();
      this.store.apply(msg);
      this.store.setConnection('closed');
      return;
    }
    this.store.apply(msg);
  }

  private onClose(): void {
    if (this.closedByUser) return;
    const saved = loadSaved();
    if (saved === null || this.store.session === null && this.deadline === null && this.store.state === null) {
      // Nothing to resume (or never joined a room).
      if (saved === null) {
        this.store.setConnection('closed');
        return;
      }
    }
    const now = Date.now();
    if (this.deadline === null) this.deadline = now + RECONNECT_WINDOW_MS;
    if (now > this.deadline) {
      // Window exceeded: the server has declared the forfeit.
      this.deadline = null;
      this.resuming = false;
      clearSaved();
      this.store.setConnection('closed');
      return;
    }
    this.store.setConnection('reconnecting', this.deadline);
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.open();
    }, RETRY_MS);
  }

  private sendRaw(payload: Record<string, unknown>): boolean {
    if (this.ws === null || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  // On page load: try to recover a saved seat.
  resumeSaved(): boolean {
    const saved = loadSaved();
    if (saved === null) return false;
    this.deadline = Date.now() + RECONNECT_WINDOW_MS;
    this.store.setConnection('reconnecting', this.deadline);
    void this.open();
    return true;
  }

  async create(nick: string): Promise<void> {
    if (await this.open()) this.sendRaw({ type: 'create', nick });
  }

  async join(room: string, nick: string): Promise<void> {
    if (await this.open()) this.sendRaw({ type: 'join', room: room.trim().toUpperCase(), nick });
  }

  move(row: number, col: number): void {
    const session = this.store.session;
    if (session === null) return;
    this.sendRaw({ type: 'move', room: session.room, row, col });
  }

  rematch(): void {
    const session = this.store.session;
    if (session === null || session.role === 'spectator') return;
    if (this.sendRaw({ type: 'rematch', room: session.room })) this.store.markRematchSent();
  }

  // Voluntary exit back to the lobby.
  leave(): void {
    this.closedByUser = true;
    this.deadline = null;
    this.resuming = false;
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    clearSaved();
    if (this.ws !== null) this.ws.close();
    this.ws = null;
    this.opening = null;
    this.store.reset();
  }
}
