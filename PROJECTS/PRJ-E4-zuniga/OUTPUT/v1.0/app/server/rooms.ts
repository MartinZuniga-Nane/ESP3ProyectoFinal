// Rooms: codes, roles, spectators, move validation order, broadcast, forfeit and rematch.
// (Ex-E4-RF-01, RF-02, RF-04, RF-07, RF-08, RF-09)
import { randomInt } from 'node:crypto';
import { applyMove, canonicalState, forfeitState, initialState, opponent, stateHash } from './engine.ts';
import type { Color, GameState, Status } from './engine.ts';
import { errorMessage, isValidNick } from './protocol.ts';
import type { ErrorCode } from './protocol.ts';
import { createSeat, isExpired, markConnected, markDisconnected, newToken, tokenMatches } from './sessions.ts';
import type { Clock, Seat } from './sessions.ts';

// Ex-RF-01
export const ROOM_CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;
// Ex-RF-02
export const MAX_SPECTATORS = 8;

// A connection as seen by the room layer; main.ts wraps the ws socket (JSON.stringify inside send).
export interface Conn {
  send(message: unknown): void;
}

// Structural subset of MoveLog so tests can inject a recorder.
export interface MoveSink {
  appendMove(record: { room: string; seq: number; color: Color; row: number; col: number; state_hash: string }): void;
  appendFinal(record: { room: string; seq: number; status: Status; state_hash: string }): void;
}

export interface MoveInput {
  room: string;
  row: unknown;
  col: unknown;
}

interface Spectator {
  nick: string;
  token: string;
  conn: Conn;
}

interface Room {
  code: string;
  state: GameState;
  seats: Seat<Conn>[]; // sorted: N first, B second
  spectators: Spectator[]; // connected spectators only
}

type Member =
  | { kind: 'player'; room: Room; seat: Seat<Conn> }
  | { kind: 'spectator'; room: Room; spec: Spectator };

function byColor(a: Seat<Conn>, b: Seat<Conn>): number {
  return (a.color === 'N' ? 0 : 1) - (b.color === 'N' ? 0 : 1);
}

export class RoomManager {
  private readonly clock: Clock;
  private readonly log: MoveSink;
  private readonly rooms = new Map<string, Room>();
  private readonly byConn = new Map<Conn, Member>();

  constructor(clock: Clock, log: MoveSink) {
    this.clock = clock;
    this.log = log;
  }

  roomCount(): number {
    return this.rooms.size;
  }

  // ---- helpers ----

  private fail(conn: Conn, code: ErrorCode): void {
    conn.send(errorMessage(code));
  }

  private newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
  }

  private sendSession(conn: Conn, room: Room, token: string, role: Color | 'spectator', nick: string): void {
    conn.send({ type: 'session', room: room.code, token, role, nick });
  }

  // Ex-RF-07: one single state object for everybody in the room.
  private stateMessage(room: Room): Record<string, unknown> {
    return {
      type: 'state',
      room: room.code,
      ...canonicalState(room.state),
      players: room.seats.map((s) => ({ nick: s.nick, color: s.color, connected: s.connected })),
      spectators: room.spectators.length,
    };
  }

  private broadcast(room: Room): void {
    const msg = this.stateMessage(room);
    for (const seat of room.seats) if (seat.conn !== null) seat.conn.send(msg);
    for (const spec of room.spectators) spec.conn.send(msg);
  }

  private memberOf(conn: Conn, room: Room): Member | null {
    const m = this.byConn.get(conn);
    return m !== undefined && m.room === room ? m : null;
  }

  // Ex-RF-08: evaluate the reconnection window against the injected clock.
  private expire(room: Room): void {
    if (room.state.status !== 'playing' || room.seats.length < 2) return;
    const now = this.clock.now();
    let loser: Seat<Conn> | null = null;
    for (const seat of room.seats) {
      if (!isExpired(seat, now)) continue;
      if (loser === null || (seat.disconnectedAt ?? 0) < (loser.disconnectedAt ?? 0)) loser = seat;
    }
    if (loser === null) return;
    room.state = forfeitState(room.state, opponent(loser.color));
    this.log.appendFinal({ room: room.code, seq: room.state.seq, status: room.state.status, state_hash: stateHash(room.state) });
    this.broadcast(room);
  }

  private collect(room: Room): void {
    const connected = room.seats.filter((s) => s.conn !== null).length + room.spectators.length;
    if (connected > 0) return;
    const now = this.clock.now();
    if (room.state.status !== 'playing' || room.seats.every((s) => isExpired(s, now))) {
      this.rooms.delete(room.code);
    }
  }

  // ---- client operations ----

  create(conn: Conn, nick: string): void {
    if (!isValidNick(nick)) return this.fail(conn, 'nick_invalid');
    if (this.byConn.has(conn)) return this.fail(conn, 'invalid_message');
    const room: Room = { code: this.newCode(), state: initialState(), seats: [], spectators: [] };
    const seat = createSeat<Conn>(nick, 'N', conn);
    room.seats.push(seat);
    this.rooms.set(room.code, room);
    this.byConn.set(conn, { kind: 'player', room, seat });
    this.sendSession(conn, room, seat.token, 'N', nick);
    this.broadcast(room);
  }

  join(conn: Conn, code: string, nick: string): void {
    if (!isValidNick(nick)) return this.fail(conn, 'nick_invalid');
    const room = this.rooms.get(code);
    if (room === undefined || this.byConn.has(conn)) return this.fail(conn, 'invalid_message');
    this.expire(room);
    if (room.seats.length < 2) {
      const seat = createSeat<Conn>(nick, 'B', conn);
      room.seats.push(seat);
      room.seats.sort(byColor);
      this.byConn.set(conn, { kind: 'player', room, seat });
      this.sendSession(conn, room, seat.token, 'B', nick);
    } else {
      if (room.spectators.length >= MAX_SPECTATORS) return this.fail(conn, 'room_full');
      const spec: Spectator = { nick, token: newToken(), conn };
      room.spectators.push(spec);
      this.byConn.set(conn, { kind: 'spectator', room, spec });
      this.sendSession(conn, room, spec.token, 'spectator', nick);
    }
    this.broadcast(room);
  }

  // Ex-RF-04 order: unknown room -> spectator -> game_over -> not_your_turn -> engine checks.
  move(conn: Conn, msg: MoveInput): void {
    const room = this.rooms.get(msg.room);
    if (room === undefined) return this.fail(conn, 'invalid_message');
    const member = this.memberOf(conn, room);
    if (member === null) return this.fail(conn, 'invalid_message');
    this.expire(room);
    if (member.kind === 'spectator') return this.fail(conn, 'spectator_cannot_move');
    if (room.state.status !== 'playing') return this.fail(conn, 'game_over');
    // Without an opponent nobody can play yet: treated as not being your turn.
    if (room.seats.length < 2 || member.seat.color !== room.state.turn) return this.fail(conn, 'not_your_turn');
    const res = applyMove(room.state, msg.row, msg.col);
    if (!res.ok) return this.fail(conn, res.code);
    room.state = res.state;
    const hash = stateHash(room.state);
    // Ex-RF-11: one line per valid move, plus one when the game ends.
    this.log.appendMove({
      room: room.code,
      seq: room.state.seq,
      color: member.seat.color,
      row: msg.row as number,
      col: msg.col as number,
      state_hash: hash,
    });
    if (room.state.status !== 'playing') {
      this.log.appendFinal({ room: room.code, seq: room.state.seq, status: room.state.status, state_hash: hash });
    }
    this.broadcast(room);
  }

  // Ex-RF-08
  resume(conn: Conn, code: string, token: string): void {
    const room = this.rooms.get(code);
    if (room === undefined || this.byConn.has(conn)) return this.fail(conn, 'invalid_message');
    this.expire(room);
    const seat = room.seats.find((s) => tokenMatches(s, token));
    if (seat === undefined) return this.fail(conn, 'invalid_message');
    if (seat.conn !== null && seat.conn !== conn) this.byConn.delete(seat.conn);
    markConnected(seat, conn);
    this.byConn.set(conn, { kind: 'player', room, seat });
    this.sendSession(conn, room, seat.token, seat.color, seat.nick);
    this.broadcast(room);
  }

  // Ex-RF-09: only after win, draw or forfeit; both players must ask.
  rematch(conn: Conn, code: string): void {
    const room = this.rooms.get(code);
    if (room === undefined) return this.fail(conn, 'invalid_message');
    const member = this.memberOf(conn, room);
    if (member === null) return this.fail(conn, 'invalid_message');
    this.expire(room);
    if (member.kind === 'spectator') return this.fail(conn, 'spectator_cannot_move');
    if (room.state.status === 'playing') return this.fail(conn, 'invalid_message');
    member.seat.wantsRematch = true;
    if (room.seats.length < 2 || !room.seats.every((s) => s.wantsRematch)) return;
    for (const seat of room.seats) {
      seat.color = opponent(seat.color);
      seat.wantsRematch = false;
    }
    room.seats.sort(byColor);
    room.state = initialState();
    for (const seat of room.seats) {
      if (seat.conn !== null) this.sendSession(seat.conn, room, seat.token, seat.color, seat.nick);
    }
    this.broadcast(room);
  }

  // Socket closed. Players keep their seat during the reconnection window.
  disconnect(conn: Conn): void {
    const member = this.byConn.get(conn);
    if (member === undefined) return;
    this.byConn.delete(conn);
    const room = member.room;
    if (member.kind === 'player') {
      markDisconnected(member.seat, this.clock);
    } else {
      room.spectators = room.spectators.filter((s) => s !== member.spec);
    }
    this.broadcast(room);
    this.collect(room);
  }

  // Evaluates expirations against the injected clock (called after __clock and by a periodic timer).
  tick(): void {
    for (const room of [...this.rooms.values()]) {
      this.expire(room);
      this.collect(room);
    }
  }
}
