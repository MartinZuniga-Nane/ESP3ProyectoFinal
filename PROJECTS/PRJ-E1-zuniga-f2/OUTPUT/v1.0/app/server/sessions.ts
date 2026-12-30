// Tokens de sesion, reloj inyectable, reconexion y abandono (E1-RF-08).
import { randomBytes } from 'node:crypto';
import { otherColor } from './engine.ts';
import type { Member, Room, RoomManager } from './rooms.ts';

// E1-RF-08: ventana de reconexion fijada por el enunciado (60 s).
export const RECONNECT_WINDOW_MS = 60_000;

// E1-RF-11/D-11: token de 32 hex con crypto.randomBytes(16).
export function newToken(): string {
  return randomBytes(16).toString('hex');
}

// Reloj inyectable: todo el tiempo de reconexion sale de now().
export interface Clock {
  now(): number;
}

// Reloj base + desfase; advance() lo usa el mensaje __clock (solo con TEST_HOOKS=1).
export class InjectedClock implements Clock {
  private offset = 0;
  private readonly base: () => number;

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

export type ResumeResult =
  | { ok: true; room: Room; member: Member }
  | { ok: false; code: 'invalid_message' };

export class SessionManager {
  private readonly rooms: RoomManager;
  private readonly clock: Clock;
  private readonly windowMs: number;

  constructor(rooms: RoomManager, clock: Clock, windowMs: number = RECONNECT_WINDOW_MS) {
    this.rooms = rooms;
    this.clock = clock;
    this.windowMs = windowMs;
  }

  // Cierre de socket: el jugador queda connected:false (el llamador difunde state).
  // Un espectador simplemente sale de la sala. Devuelve la sala afectada.
  disconnect(code: string, token: string): Room | undefined {
    const room = this.rooms.get(code);
    if (!room) return undefined;
    const member = room.members.find((m) => m.token === token);
    if (!member) return undefined;
    if (member.role === 'spectator') {
      room.members = room.members.filter((m) => m !== member);
      return room;
    }
    if (member.connected) {
      member.connected = false;
      member.disconnectedAt = this.clock.now();
    }
    return room;
  }

  // E1-RF-08: resume dentro de la ventana re-vincula al jugador. Antes se evalua la
  // expiracion de su sala, de modo que un resume tardio ve el forfeit ya aplicado.
  resume(code: string, token: string): ResumeResult {
    const room = this.rooms.get(code);
    if (!room) return { ok: false, code: 'invalid_message' };
    const member = room.members.find((m) => m.token === token);
    if (!member) return { ok: false, code: 'invalid_message' };
    this.expireRoom(room);
    member.connected = true;
    member.disconnectedAt = null;
    return { ok: true, room, member };
  }

  // Aplica el forfeit si algun jugador lleva desconectado mas que la ventana.
  // Con menos de dos jugadores no hay rival al que dar la victoria: no hay forfeit.
  private expireRoom(room: Room): boolean {
    if (room.state.status !== 'playing') return false;
    const players = room.members.filter((m) => m.role !== 'spectator');
    if (players.length < 2) return false;
    const now = this.clock.now();
    const expired = players
      .filter((p) => !p.connected && p.disconnectedAt !== null && now - p.disconnectedAt > this.windowMs)
      .sort((a, b) => (a.disconnectedAt ?? 0) - (b.disconnectedAt ?? 0));
    const loser = expired[0];
    if (!loser || loser.role === 'spectator') return false;
    // Abandono: board, seq y win_cells quedan sin cambio.
    room.state = {
      ...room.state,
      status: 'forfeit',
      winner: otherColor(loser.role),
      turn: null,
    };
    room.rematchVotes.clear();
    return true;
  }

  // Evalua todas las salas; devuelve las que pasaron a forfeit (el llamador difunde state
  // y escribe la linea final del registro).
  expire(): Room[] {
    const changed: Room[] = [];
    for (const room of this.rooms.rooms.values()) {
      if (this.expireRoom(room)) changed.push(room);
    }
    return changed;
  }
}
