// Sessions: tokens, injectable clock and reconnection window. (Ex-E4-RF-08, RNF-01)
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Color } from './engine.ts';

// Ex-RF-08: reconnection window fixed by the SPEC (D-01): resume accepted up to 60000 ms inclusive.
export const RECONNECT_WINDOW_MS = 60000;

// Ex-RNF-01: all time used by the game logic comes from an injectable clock.
export interface Clock {
  now(): number;
}

export class ManualClock implements Clock {
  private current: number;

  constructor(start: number = 0) {
    this.current = start;
  }

  now(): number {
    return this.current;
  }

  advance(ms: number): void {
    this.current += ms;
  }
}

export const systemClock: Clock = { now: () => Date.now() };

// A player seat. `conn` is null while disconnected.
export interface Seat<C> {
  nick: string;
  color: Color;
  token: string;
  conn: C | null;
  connected: boolean;
  disconnectedAt: number | null;
  wantsRematch: boolean;
}

// Ex-D-16: 32 hex chars from crypto.randomBytes(16).
export function newToken(): string {
  return randomBytes(16).toString('hex');
}

export function createSeat<C>(nick: string, color: Color, conn: C): Seat<C> {
  return { nick, color, token: newToken(), conn, connected: true, disconnectedAt: null, wantsRematch: false };
}

export function tokenMatches<C>(seat: Seat<C>, token: string): boolean {
  const a = Buffer.from(seat.token, 'utf8');
  const b = Buffer.from(token, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function markDisconnected<C>(seat: Seat<C>, clock: Clock): void {
  seat.conn = null;
  seat.connected = false;
  seat.disconnectedAt = clock.now();
}

export function markConnected<C>(seat: Seat<C>, conn: C): void {
  seat.conn = conn;
  seat.connected = true;
  seat.disconnectedAt = null;
}

// Forfeit only when the window is exceeded (strictly greater than 60000 ms).
export function isExpired<C>(seat: Seat<C>, now: number): boolean {
  return seat.disconnectedAt !== null && now - seat.disconnectedAt > RECONNECT_WINDOW_MS;
}
