// Sesiones, reloj inyectable, reconexión y abandono (E1-RF-08).
// Todo el tiempo sale de un objeto clock con now(); nunca se usa tiempo real aquí.
// El limitador de ritmo (ratelimit.ts) es independiente y sí usa performance.now().
import type { Color } from './engine.ts';
import { errorMessage } from './protocol.ts';
import type { ErrorCode } from './protocol.ts';
import type { Client, Rooms } from './rooms.ts';

// E1-RF-08: ventana de reconexión fijada por el enunciado (60 s).
export const RECONNECT_WINDOW_MS = 60_000;

// Reloj inyectable. advance es opcional: solo lo necesita el mensaje de pruebas __clock.
export interface Clock {
  now(): number;
  advance?(ms: number): void;
}

// Reloj base + desplazamiento manual. En pruebas la base es () => 0.
export class OffsetClock implements Clock {
  private readonly base: () => number;
  private offset = 0;

  constructor(base: () => number = () => Date.now()) {
    this.base = base;
  }

  now(): number {
    return this.base() + this.offset;
  }

  advance(ms: number): void {
    this.offset += ms;
  }
}

export interface SessionsOptions {
  // TEST_HOOKS=1: habilita __clock.
  testHooks?: boolean;
}

interface Pending {
  key: string;
  room: string;
  color: Color;
  since: number;
}

export class Sessions {
  private readonly rooms: Rooms;
  private readonly clock: Clock;
  private readonly testHooks: boolean;
  // Jugadores desconectados a la espera de resume, por sala y color.
  private readonly pending = new Map<string, Pending>();

  constructor(rooms: Rooms, clock: Clock, opts: SessionsOptions = {}) {
    this.rooms = rooms;
    this.clock = clock;
    this.testHooks = opts.testHooks === true;
  }

  private static key(room: string, color: Color): string {
    return room + ':' + color;
  }

  private reject(client: Client, code: ErrorCode): ErrorCode {
    client.send(errorMessage(code));
    return code;
  }

  // E1-RF-08: cierre de socket. Rooms marca connected:false y difunde; aquí arranca el plazo.
  handleClose(client: Client): void {
    const res = this.rooms.disconnect(client);
    if (!res || res.role === 'spectator') return;
    const state = this.rooms.getState(res.room);
    if (!state || state.status !== 'playing') return;
    const key = Sessions.key(res.room, res.role);
    this.pending.set(key, { key, room: res.room, color: res.role, since: this.clock.now() });
  }

  // Evalúa expiraciones: transcurso > 60 000 ms => forfeit (el que se fue antes pierde primero).
  // Lo llama también main.ts periódicamente (sin tiempo propio aquí).
  evaluate(): void {
    const now = this.clock.now();
    const due = [...this.pending.values()]
      .filter((p) => now - p.since > RECONNECT_WINDOW_MS)
      .sort((a, b) => a.since - b.since);
    for (const p of due) {
      this.pending.delete(p.key);
      this.rooms.forfeit(p.room, p.color);
    }
  }

  // E1-RF-08: resume{room,token}. Con transcurso <= 60 000 ms re-vincula y reenvía session + state.
  // Con transcurso mayor el abandono ya se aplicó en evaluate() y el jugador ve el estado forfeit.
  resume(client: Client, room: string, token: string): ErrorCode | null {
    this.evaluate();
    // Se observa el mensaje session que emite Rooms para saber qué color volvió.
    // `as string | null` evita que TS estreche `role` a null (se asigna dentro de un closure).
    let role = null as string | null;
    const original = client.send;
    client.send = function (msg: unknown): void {
      const m = msg as { type?: unknown; role?: unknown };
      if (m && m.type === 'session' && typeof m.role === 'string') role = m.role;
      original.call(client, msg);
    };
    let res: ErrorCode | null;
    try {
      res = this.rooms.resume(client, room, token);
    } finally {
      client.send = original;
    }
    if (res === null && (role === 'R' || role === 'A')) {
      this.pending.delete(Sessions.key(room, role));
    }
    return res;
  }

  // Mensaje de pruebas __clock{advance_ms}: solo con TEST_HOOKS=1; si no, invalid_message.
  clockMessage(client: Client, advanceMs: unknown): ErrorCode | null {
    if (!this.testHooks || typeof this.clock.advance !== 'function') {
      return this.reject(client, 'invalid_message');
    }
    if (typeof advanceMs !== 'number' || !Number.isFinite(advanceMs) || advanceMs < 0) {
      return this.reject(client, 'invalid_message');
    }
    this.clock.advance(advanceMs);
    this.evaluate();
    return null;
  }
}
