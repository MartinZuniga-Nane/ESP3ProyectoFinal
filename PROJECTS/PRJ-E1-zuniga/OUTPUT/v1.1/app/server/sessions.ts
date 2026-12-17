import { randomBytes } from 'node:crypto';
import type { Color, GameState } from './engine.ts';

// E1-RF-08: reconnection window fixed by the SPEC (60 s), measured with the injected clock.
export const RECONNECT_WINDOW_MS = 60_000;

// E1-RF-08: injectable clock. All reconnection timing goes through now().
export interface Clock {
  now(): number;
}

export class SystemClock implements Clock {
  now(): number {
    return Date.now();
  }
}

// Manual clock used by TEST_HOOKS (`__clock`) and by unit tests.
export class ManualClock implements Clock {
  private t: number;

  constructor(start: number = 0) {
    this.t = start;
  }

  now(): number {
    return this.t;
  }

  advance(ms: number): void {
    this.t += ms;
  }
}

// E1-RF-08: session token = 32 hex chars from crypto.randomBytes(16).
export function generateToken(): string {
  return randomBytes(16).toString('hex');
}

export function isTokenFormat(token: string): boolean {
  return /^[0-9a-f]{32}$/.test(token);
}

interface Binding {
  room: string;
  memberId: number;
}

interface Pending {
  room: string;
  memberId: number;
  at: number;
  expired: boolean;
}

export interface Expired {
  room: string;
  memberId: number;
}

export type ResumeResult =
  // wasDisconnected=false: the token was valid but the member never dropped (re-bind only).
  | { ok: true; memberId: number; wasDisconnected: boolean }
  | { ok: false; reason: 'unknown' }
  // The window elapsed: the caller must apply the forfeit (see expireDue / forfeitState).
  | { ok: false; reason: 'expired'; memberId: number };

function keyOf(room: string, memberId: number): string {
  return room + ':' + memberId;
}

// E1-RF-08: tokens and disconnection bookkeeping. Pure state, no sockets, no real timers.
export class SessionStore {
  private readonly clock: Clock;
  private readonly tokens = new Map<string, Binding>();
  private readonly tokenByMember = new Map<string, string>();
  private readonly pending = new Map<string, Pending>();

  constructor(clock: Clock) {
    this.clock = clock;
  }

  // Issue (or replace) the token of a member; a rematch issues a fresh one.
  issue(room: string, memberId: number): string {
    const key = keyOf(room, memberId);
    const old = this.tokenByMember.get(key);
    if (old !== undefined) this.tokens.delete(old);
    let token = generateToken();
    while (this.tokens.has(token)) token = generateToken();
    this.tokens.set(token, { room, memberId });
    this.tokenByMember.set(key, token);
    return token;
  }

  // The player's socket closed: remember when (injected clock).
  // A stale expired entry (from an earlier drop) must not block a fresh 60 s window.
  markDisconnected(room: string, memberId: number): void {
    const key = keyOf(room, memberId);
    const existing = this.pending.get(key);
    if (existing !== undefined && !existing.expired) return;
    this.pending.set(key, { room, memberId, at: this.clock.now(), expired: false });
  }

  isPending(room: string, memberId: number): boolean {
    const p = this.pending.get(keyOf(room, memberId));
    return p !== undefined && !p.expired;
  }

  // `resume{room,token}`: <= 60 000 ms since the close re-binds; more means expired.
  resume(room: string, token: string): ResumeResult {
    const binding = this.tokens.get(token);
    if (binding === undefined || binding.room !== room) return { ok: false, reason: 'unknown' };
    const key = keyOf(room, binding.memberId);
    const p = this.pending.get(key);
    if (p === undefined) return { ok: true, memberId: binding.memberId, wasDisconnected: false };
    if (p.expired || this.clock.now() - p.at > RECONNECT_WINDOW_MS) {
      // The caller applies the forfeit; clear the entry so a later drop starts a new window.
      this.pending.delete(key);
      return { ok: false, reason: 'expired', memberId: binding.memberId };
    }
    this.pending.delete(key);
    return { ok: true, memberId: binding.memberId, wasDisconnected: true };
  }

  // Evaluate expirations against the injected clock; returns the newly expired members once.
  expireDue(): Expired[] {
    const now = this.clock.now();
    const out: Expired[] = [];
    for (const p of this.pending.values()) {
      if (!p.expired && now - p.at > RECONNECT_WINDOW_MS) {
        p.expired = true;
        out.push({ room: p.room, memberId: p.memberId });
      }
    }
    return out;
  }

  // Drop every token and pending entry of a room (room closed).
  clearRoom(room: string): void {
    for (const [token, b] of this.tokens) {
      if (b.room === room) {
        this.tokens.delete(token);
        this.tokenByMember.delete(keyOf(b.room, b.memberId));
      }
    }
    for (const [key, p] of this.pending) {
      if (p.room === room) this.pending.delete(key);
    }
  }
}

// E1-RF-08: abandonment. `loser` is the color of the player who did not come back.
// Only a game in progress can be forfeited; seq is unchanged (it counts valid moves).
export function forfeitState(state: GameState, loser: Color): GameState {
  if (state.status !== 'playing') return state;
  const winner: Color = loser === 'R' ? 'A' : 'R';
  return {
    board: state.board.slice(),
    seq: state.seq,
    status: 'forfeit',
    turn: null,
    winner,
    win_cells: [],
  };
}
