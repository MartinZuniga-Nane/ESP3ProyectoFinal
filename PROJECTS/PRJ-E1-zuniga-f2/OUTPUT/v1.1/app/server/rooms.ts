// Salas, roles, difusión de estado y revancha (E1-RF-01, E1-RF-02, E1-RF-07, E1-RF-09, E1-RF-11).
// No conoce sockets concretos ni el tiempo: recibe clientes con send() y un registro inyectado.
import { randomBytes, randomInt } from 'node:crypto';
import { initialState, otherColor, stateHash } from './engine.ts';
import type { Color, GameState } from './engine.ts';
import { checkMove, errorMessage, isValidNick } from './protocol.ts';
import type { ErrorCode } from './protocol.ts';
import type { MoveLog } from './movelog.ts';

// E1-RF-01: alfabeto y longitud del código de sala.
export const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;
// E1-RF-02: máximo de espectadores.
export const MAX_SPECTATORS = 8;

export interface Client {
  send(msg: unknown): void;
}

export type Role = Color | 'spectator';

interface Member {
  nick: string;
  token: string;
  role: Role;
  client: Client | null;
}

interface Room {
  code: string;
  state: GameState;
  seats: Record<Color, Member | null>;
  spectators: Member[];
  rematch: Set<Color>;
}

interface Binding {
  room: Room;
  member: Member;
}

export class Rooms {
  private readonly rooms = new Map<string, Room>();
  private readonly bindings = new Map<Client, Binding>();
  private readonly log: MoveLog;

  constructor(log: MoveLog) {
    this.log = log;
  }

  has(code: string): boolean {
    return this.rooms.has(code);
  }

  getState(code: string): GameState | undefined {
    return this.rooms.get(code)?.state;
  }

  // E1-RF-01: código único entre las salas activas.
  private newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
  }

  private reject(client: Client, code: ErrorCode): ErrorCode {
    client.send(errorMessage(code));
    return code;
  }

  private newMember(client: Client, nick: string, role: Role): Member {
    return { nick, token: randomBytes(16).toString('hex'), role, client };
  }

  private sendSession(room: Room, member: Member): void {
    member.client?.send({
      type: 'session',
      room: room.code,
      token: member.token,
      role: member.role,
      nick: member.nick,
    });
  }

  // Mensaje state completo (E1-RF-07).
  private stateMessage(room: Room): Record<string, unknown> {
    const s = room.state;
    const players: { nick: string; color: Color; connected: boolean }[] = [];
    for (const color of ['R', 'A'] as Color[]) {
      const m = room.seats[color];
      if (m) players.push({ nick: m.nick, color, connected: m.client !== null });
    }
    return {
      type: 'state',
      room: room.code,
      seq: s.seq,
      status: s.status,
      board: s.board,
      turn: s.turn,
      winner: s.winner,
      win_cells: s.win_cells,
      players,
      spectators: room.spectators.filter((m) => m.client !== null).length,
    };
  }

  private broadcast(room: Room): void {
    const msg = this.stateMessage(room);
    for (const color of ['R', 'A'] as Color[]) room.seats[color]?.client?.send(msg);
    for (const m of room.spectators) m.client?.send(msg);
  }

  // E1-RF-01/02: el creador es R y mueve primero. Devuelve el código, o null si hubo error.
  create(client: Client, nick: string): string | null {
    if (this.bindings.has(client)) {
      this.reject(client, 'invalid_message');
      return null;
    }
    if (!isValidNick(nick)) {
      this.reject(client, 'nick_invalid');
      return null;
    }
    const room: Room = {
      code: this.newCode(),
      state: initialState(),
      seats: { R: null, A: null },
      spectators: [],
      rematch: new Set<Color>(),
    };
    const member = this.newMember(client, nick, 'R');
    room.seats.R = member;
    this.rooms.set(room.code, room);
    this.bindings.set(client, { room, member });
    this.sendSession(room, member);
    this.broadcast(room);
    return room.code;
  }

  // E1-RF-02: segundo = A; después espectadores (máx. 8; el 9.º recibe room_full).
  join(client: Client, code: string, nick: string): ErrorCode | null {
    if (this.bindings.has(client)) return this.reject(client, 'invalid_message');
    if (!isValidNick(nick)) return this.reject(client, 'nick_invalid');
    const room = this.rooms.get(code);
    if (!room) return this.reject(client, 'invalid_message');
    let member: Member;
    if (room.seats.A === null) {
      member = this.newMember(client, nick, 'A');
      room.seats.A = member;
    } else {
      if (room.spectators.length >= MAX_SPECTATORS) return this.reject(client, 'room_full');
      member = this.newMember(client, nick, 'spectator');
      room.spectators.push(member);
    }
    this.bindings.set(client, { room, member });
    this.sendSession(room, member);
    this.broadcast(room);
    return null;
  }

  // E1-RF-04/07/11: valida con protocol.checkMove, registra y difunde.
  move(client: Client, code: string, col: unknown): ErrorCode | null {
    const room = this.rooms.get(code);
    const binding = this.bindings.get(client);
    const ctx =
      room && binding && binding.room === room
        ? { role: binding.member.role, state: room.state }
        : null;
    const res = checkMove(ctx, col);
    if (!res.ok) return this.reject(client, res.code);
    const r = room!;
    const color = binding!.member.role as Color;
    r.state = res.state;
    const hash = stateHash(r.state);
    this.log.appendMove({ room: r.code, seq: r.state.seq, color, col: res.col, state_hash: hash });
    if (r.state.status !== 'playing') {
      this.log.appendFinal({
        room: r.code,
        seq: r.state.seq,
        final: true,
        status: r.state.status,
        state_hash: hash,
      });
    }
    this.broadcast(r);
    return null;
  }

  // E1-RF-09: solo tras win|draw|forfeit y con ambos jugadores de acuerdo.
  rematch(client: Client, code: string): ErrorCode | null {
    const room = this.rooms.get(code);
    const binding = this.bindings.get(client);
    if (!room || !binding || binding.room !== room) return this.reject(client, 'invalid_message');
    const role = binding.member.role;
    if (role === 'spectator') return this.reject(client, 'spectator_cannot_move');
    if (room.state.status === 'playing') return this.reject(client, 'invalid_message');
    room.rematch.add(role);
    if (room.rematch.size < 2 || !room.seats.R || !room.seats.A) return null;
    // E1-RF-08: nunca se reinicia la partida con un asiento desconectado (no habría plazo de
    // reconexión en curso). El voto del desconectado ya se retiró en disconnect(); esto es defensa extra.
    if (room.seats.R.client === null || room.seats.A.client === null) return null;

    // Intercambio de colores: el antiguo segundo pasa a R y mueve primero.
    const oldR = room.seats.R;
    const oldA = room.seats.A;
    oldR.role = 'A';
    oldA.role = 'R';
    room.seats = { R: oldA, A: oldR };
    room.rematch = new Set<Color>();
    room.state = initialState();
    this.sendSession(room, oldA);
    this.sendSession(room, oldR);
    this.broadcast(room);
    return null;
  }

  // Abandono (E1-RF-08): lo invoca sessions.ts al vencer el plazo. board, seq y win_cells no cambian.
  forfeit(code: string, loser: Color): boolean {
    const room = this.rooms.get(code);
    if (!room || room.state.status !== 'playing') return false;
    room.state = {
      ...room.state,
      status: 'forfeit',
      turn: null,
      winner: otherColor(loser),
    };
    this.log.appendFinal({
      room: room.code,
      seq: room.state.seq,
      final: true,
      status: 'forfeit',
      state_hash: stateHash(room.state),
    });
    this.broadcast(room);
    return true;
  }

  // Cierre de socket: el jugador queda connected:false; el espectador sale. Devuelve quién era.
  // E1-RF-08/09: al desconectarse un jugador se retira su voto de revancha; así una revancha nunca
  // arranca con un asiento desconectado y sin plazo de reconexión.
  disconnect(client: Client): { room: string; role: Role } | null {
    const binding = this.bindings.get(client);
    if (!binding) return null;
    this.bindings.delete(client);
    const { room, member } = binding;
    if (member.role === 'spectator') {
      room.spectators = room.spectators.filter((m) => m !== member);
    } else {
      member.client = null;
      room.rematch.delete(member.role);
    }
    this.broadcast(room);
    return { room: room.code, role: member.role };
  }

  // Reanudación con token: re-vincula al jugador, reenvía session y state. El plazo lo valida sessions.ts.
  resume(client: Client, code: string, token: string): ErrorCode | null {
    const room = this.rooms.get(code);
    if (!room || this.bindings.has(client)) return this.reject(client, 'invalid_message');
    let member: Member | null = null;
    for (const color of ['R', 'A'] as Color[]) {
      const m = room.seats[color];
      if (m && m.token === token) member = m;
    }
    if (!member) return this.reject(client, 'invalid_message');
    if (member.client) this.bindings.delete(member.client);
    member.client = client;
    this.bindings.set(client, { room, member });
    this.sendSession(room, member);
    this.broadcast(room);
    return null;
  }
}
