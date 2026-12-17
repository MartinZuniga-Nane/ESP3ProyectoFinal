// E1-RF-07, E1-RF-08: WebSocket transport. Sends client messages, stores the session token
// and re-binds with `resume` after an unexpected close. No game rules here.
import { RECONNECT_WINDOW_MS, parseServerMessage } from './state.ts';
import type { ClientOut, ErrorMessage, SessionMessage, StateMessage, Store } from './state.ts';

export type ConnStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface NetEvents {
  onSession(msg: SessionMessage): void;
  onState(msg: StateMessage): void;
  onError(msg: ErrorMessage): void;
  onConn(status: ConnStatus): void;
  // The saved session could not be resumed (expired window or unknown token).
  onResumeFailed(): void;
}

interface Saved {
  room: string;
  token: string;
}

const STORAGE_KEY = 'c4.session';
const RETRY_MS = 1000;
// Real-time grace on top of the SPEC window before the client stops retrying.
const GIVE_UP_MS = RECONNECT_WINDOW_MS + 5000;

function loadSaved(): Saved | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw === null) return null;
    const data: unknown = JSON.parse(raw);
    if (typeof data !== 'object' || data === null) return null;
    const rec = data as Record<string, unknown>;
    if (typeof rec.room !== 'string' || typeof rec.token !== 'string') return null;
    return { room: rec.room, token: rec.token };
  } catch {
    return null;
  }
}

function storeSaved(saved: Saved | null): void {
  try {
    if (saved === null) sessionStorage.removeItem(STORAGE_KEY);
    else sessionStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // Storage may be unavailable; reconnection then simply is not possible after a reload.
  }
}

function wsUrl(): string {
  const scheme = location.protocol === 'https:' ? 'wss://' : 'ws://';
  return scheme + location.host + '/ws';
}

export class Net {
  private readonly store: Store;
  private readonly events: NetEvents;
  private ws: WebSocket | null = null;
  private wanted = false;
  private resuming = false;
  private queue: string[] = [];
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private droppedAt = 0;

  constructor(store: Store, events: NetEvents) {
    this.store = store;
    this.events = events;
  }

  hasSavedSession(): boolean {
    return loadSaved() !== null;
  }

  // E1-RF-01: create a room with the given nickname.
  create(nick: string): void {
    this.send({ type: 'create', nick });
  }

  join(room: string, nick: string): void {
    this.send({ type: 'join', room, nick });
  }

  // The server validates everything; the client only forwards the chosen column.
  move(col: number): void {
    const room = this.store.session?.room;
    if (room === undefined) return;
    this.send({ type: 'move', room, col });
  }

  rematch(): void {
    const room = this.store.session?.room;
    if (room === undefined) return;
    this.send({ type: 'rematch', room });
  }

  // E1-RF-08: after a page reload, re-bind with the stored token. Returns false when there is none.
  resumeSaved(): boolean {
    const saved = loadSaved();
    if (saved === null) return false;
    this.wanted = true;
    this.droppedAt = Date.now();
    this.resuming = true;
    this.queue = [JSON.stringify({ type: 'resume', room: saved.room, token: saved.token })];
    this.open('connecting');
    return true;
  }

  // Voluntary leave: forget the session and close the socket.
  disconnect(): void {
    this.wanted = false;
    this.resuming = false;
    this.clearRetry();
    this.queue = [];
    storeSaved(null);
    const ws = this.ws;
    this.ws = null;
    if (ws !== null) ws.close();
    this.events.onConn('closed');
  }

  private send(msg: ClientOut): void {
    const text = JSON.stringify(msg);
    const ws = this.ws;
    if (ws !== null && ws.readyState === WebSocket.OPEN) {
      ws.send(text);
      return;
    }
    this.queue.push(text);
    this.wanted = true;
    if (ws === null) this.open('connecting');
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private open(status: ConnStatus): void {
    if (this.ws !== null) return;
    this.clearRetry();
    this.events.onConn(status);
    const ws = new WebSocket(wsUrl());
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.events.onConn('open');
      const pending = this.queue;
      this.queue = [];
      for (const text of pending) ws.send(text);
    };

    ws.onmessage = (ev: MessageEvent) => {
      if (this.ws !== ws || typeof ev.data !== 'string') return;
      this.handle(ev.data);
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.onDropped();
    };

    ws.onerror = () => {
      // The close event follows; reconnection is handled there.
    };
  }

  private handle(raw: string): void {
    const msg = parseServerMessage(raw);
    if (msg === null) return;
    switch (msg.type) {
      case 'session':
        this.resuming = false;
        storeSaved({ room: msg.room, token: msg.token });
        this.store.applySession(msg);
        this.events.onSession(msg);
        return;
      case 'state':
        this.store.applyState(msg);
        this.events.onState(msg);
        return;
      case 'error':
        if (this.resuming) {
          // E1-RF-08: the window elapsed or the token is unknown.
          this.resuming = false;
          this.wanted = false;
          storeSaved(null);
          this.events.onResumeFailed();
          return;
        }
        this.events.onError(msg);
        return;
    }
  }

  // E1-RF-08: unexpected close. While a session exists, keep trying to resume.
  private onDropped(): void {
    const saved = loadSaved();
    if (!this.wanted || saved === null) {
      this.events.onConn('closed');
      return;
    }
    if (this.droppedAt === 0) this.droppedAt = Date.now();
    if (Date.now() - this.droppedAt > GIVE_UP_MS) {
      this.droppedAt = 0;
      this.wanted = false;
      storeSaved(null);
      this.events.onConn('closed');
      this.events.onResumeFailed();
      return;
    }
    this.events.onConn('reconnecting');
    this.clearRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      const again = loadSaved();
      if (again === null || !this.wanted) return;
      this.resuming = true;
      this.queue = [JSON.stringify({ type: 'resume', room: again.room, token: again.token })];
      this.open('reconnecting');
    }, RETRY_MS);
  }
}
