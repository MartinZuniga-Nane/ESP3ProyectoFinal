import { randomInt } from 'node:crypto';
import { emptyState } from './engine.ts';
import type { Color, GameState } from './engine.ts';
import type { ErrorCode } from './protocol.ts';

// E1-RF-01: room code alphabet and length (no 0, 1, O, I ambiguity digits).
export const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;
// E1-RF-02: maximum number of spectators per room (the 9th gets room_full).
export const MAX_SPECTATORS = 8;

const MAX_CODE_ATTEMPTS = 1000;

export type Role = Color | 'spectator';

// A participant of a room. Socket binding and tokens live in other modules (sessions/main).
export interface Member {
  id: number;
  nick: string;
  role: Role;
  connected: boolean;
}

export interface Room {
  code: string;
  state: GameState;
  members: Member[];
  // Ids of players who already sent `rematch` for the finished game (E1-RF-09).
  rematchVotes: Set<number>;
}

export interface PlayerView {
  nick: string;
  color: Color;
  connected: boolean;
}

export type EnterResult = { ok: true; room: Room; member: Member } | { ok: false; code: ErrorCode };

export type RematchResult =
  | { ok: false; code: ErrorCode }
  // started=false: vote recorded, waiting for the other player.
  // started=true: new game; `players` are the members whose role changed (each needs a new session).
  | { ok: true; started: boolean; room: Room; players: Member[] };

// E1-RF-01: random code from the alphabet via crypto.randomInt, retried until unique.
export function generateCode(
  exists: (code: string) => boolean,
  rand: (max: number) => number = (max) => randomInt(max),
): string {
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[rand(CODE_ALPHABET.length)];
    if (!exists(code)) return code;
  }
  throw new Error('could not generate a unique room code');
}

export class RoomRegistry {
  private readonly rooms = new Map<string, Room>();
  private nextId = 1;
  private readonly rand: (max: number) => number;

  constructor(rand: (max: number) => number = (max) => randomInt(max)) {
    this.rand = rand;
  }

  get size(): number {
    return this.rooms.size;
  }

  get(code: string): Room | null {
    return this.rooms.get(code) ?? null;
  }

  private newMember(nick: string, role: Role): Member {
    return { id: this.nextId++, nick, role, connected: true };
  }

  // E1-RF-01, E1-RF-02: the creator is R and moves first.
  create(nick: string): { room: Room; member: Member } {
    const code = generateCode((c) => this.rooms.has(c), this.rand);
    const member = this.newMember(nick, 'R');
    const room: Room = { code, state: emptyState(), members: [member], rematchVotes: new Set() };
    this.rooms.set(code, room);
    return { room, member };
  }

  // E1-RF-02: second = A, third onwards = spectators (max 8, then room_full).
  join(code: string, nick: string): EnterResult {
    const room = this.rooms.get(code);
    if (!room) return { ok: false, code: 'invalid_message' };
    const hasA = room.members.some((m) => m.role === 'A');
    let role: Role;
    if (!hasA) {
      role = 'A';
    } else {
      if (this.spectatorsIn(room) >= MAX_SPECTATORS) return { ok: false, code: 'room_full' };
      role = 'spectator';
    }
    const member = this.newMember(nick, role);
    room.members.push(member);
    return { ok: true, room, member };
  }

  roleOf(code: string, memberId: number): Role | null {
    const room = this.rooms.get(code);
    const member = room?.members.find((m) => m.id === memberId);
    return member ? member.role : null;
  }

  // Socket closed: spectators leave, players stay but are marked disconnected (E1-RF-08).
  leave(code: string, memberId: number): Room | null {
    const room = this.rooms.get(code);
    if (!room) return null;
    const member = room.members.find((m) => m.id === memberId);
    if (!member) return room;
    if (member.role === 'spectator') {
      room.members = room.members.filter((m) => m.id !== memberId);
    } else {
      member.connected = false;
    }
    return room;
  }

  // A player came back (resume).
  reconnect(code: string, memberId: number): Room | null {
    const room = this.rooms.get(code);
    const member = room?.members.find((m) => m.id === memberId);
    if (!room || !member) return null;
    member.connected = true;
    return room;
  }

  remove(code: string): void {
    this.rooms.delete(code);
  }

  // E1-RF-09: rematch only after win|draw|forfeit; when both players accepted, swap colors.
  requestRematch(code: string, memberId: number): RematchResult {
    const room = this.rooms.get(code);
    if (!room) return { ok: false, code: 'invalid_message' };
    const member = room.members.find((m) => m.id === memberId);
    if (!member || member.role === 'spectator') return { ok: false, code: 'invalid_message' };
    if (room.state.status === 'playing') return { ok: false, code: 'invalid_message' };

    room.rematchVotes.add(member.id);
    const players = room.members.filter((m) => m.role !== 'spectator');
    if (players.length < 2 || !players.every((p) => room.rematchVotes.has(p.id))) {
      return { ok: true, started: false, room, players: [] };
    }

    for (const p of players) p.role = p.role === 'R' ? 'A' : 'R';
    room.state = emptyState();
    room.rematchVotes.clear();
    return { ok: true, started: true, room, players };
  }

  private spectatorsIn(room: Room): number {
    return room.members.filter((m) => m.role === 'spectator').length;
  }
}

// E1-RF-07: `players` field of the state message, R first.
export function playersView(room: Room): PlayerView[] {
  const out: PlayerView[] = [];
  for (const color of ['R', 'A'] as const) {
    const m = room.members.find((x) => x.role === color);
    if (m) out.push({ nick: m.nick, color, connected: m.connected });
  }
  return out;
}

// E1-RF-07: number of connected spectators.
export function spectatorCount(room: Room): number {
  return room.members.filter((m) => m.role === 'spectator' && m.connected).length;
}
