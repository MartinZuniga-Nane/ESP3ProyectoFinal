// Tokens de sesión, reloj inyectable, reconexión y abandono (E1-RF-08, D-01, D-07).
// Sin sockets ni temporizadores: main.ts decide cuándo llamar a expire (intervalo real o __clock).
import { randomBytes } from 'node:crypto';
import { forfeit } from './engine.ts';
import type { Player, Room, Session } from './rooms.ts';

// E1-RF-08: plazo de reconexión fijado por la SPEC (60 s), medido con el reloj inyectado.
export const RECONNECT_MS = 60000;
// D-05: token = 32 caracteres hex de crypto.randomBytes(16).
export const TOKEN_BYTES = 16;

export interface Clock {
  now(): number;
}

export interface TestClock extends Clock {
  // Avanza el reloj ms milisegundos y devuelve el nuevo instante.
  advance(ms: number): number;
}

// D-07: reloj manual para TEST_HOOKS (__clock) y pruebas unitarias.
export function createTestClock(start: number = 0): TestClock {
  let t = start;
  return {
    now(): number {
      return t;
    },
    advance(ms: number): number {
      if (!Number.isFinite(ms) || ms < 0) throw new RangeError('advance requiere ms finito y ≥ 0');
      t += ms;
      return t;
    },
  };
}

export const systemClock: Clock = {
  now(): number {
    return Date.now();
  },
};

export function newToken(): string {
  return randomBytes(TOKEN_BYTES).toString('hex');
}

export type DisconnectResult =
  | { kind: 'player'; player: Player }
  | { kind: 'spectator' }
  | { kind: 'unknown' };

// E1-RF-08: al cerrarse el socket de un jugador se marca connected:false y se guarda el instante
// (si ya estaba desconectado se conserva el primero). Un espectador simplemente sale de la sala.
export function markDisconnected(room: Room, token: string, clock: Clock): DisconnectResult {
  const player = room.players.find((p) => p.token === token);
  if (player !== undefined) {
    if (player.connected || player.disconnectedAt === null) {
      player.connected = false;
      player.disconnectedAt = clock.now();
    }
    return { kind: 'player', player };
  }
  const before = room.spectators.length;
  room.spectators = room.spectators.filter((s) => s.token !== token);
  return room.spectators.length < before ? { kind: 'spectator' } : { kind: 'unknown' };
}

export type ResumeResult = { ok: true; session: Session } | { ok: false; code: 'invalid_message' };

// E1-RF-08: se acepta si now − disconnectedAt ≤ RECONNECT_MS; re-asocia al jugador.
// main.ts reenvía session + state al cliente que reanuda.
export function resume(room: Room, token: string, clock: Clock): ResumeResult {
  const player = room.players.find((p) => p.token === token);
  if (player === undefined) return { ok: false, code: 'invalid_message' };
  if (player.disconnectedAt !== null && clock.now() - player.disconnectedAt > RECONNECT_MS) {
    return { ok: false, code: 'invalid_message' };
  }
  player.connected = true;
  player.disconnectedAt = null;
  return {
    ok: true,
    session: { room: room.code, token: player.token, role: player.color, nick: player.nick },
  };
}

// E1-RF-08: en cada sala en juego, el jugador desconectado más de RECONNECT_MS pierde por
// abandono (status forfeit, winner = el otro color, turn null). Si ambos vencieron, pierde quien
// se desconectó antes. Devuelve las salas cuyo estado cambió (para difundir y registrar final).
export function expire(rooms: Iterable<Room>, clock: Clock): Room[] {
  const now = clock.now();
  const affected: Room[] = [];
  for (const room of rooms) {
    if (room.state.status !== 'playing' || room.players.length < 2) continue;
    let loser: Player | null = null;
    let loserAt = Infinity;
    for (const p of room.players) {
      if (p.connected || p.disconnectedAt === null) continue;
      if (now - p.disconnectedAt > RECONNECT_MS && p.disconnectedAt < loserAt) {
        loser = p;
        loserAt = p.disconnectedAt;
      }
    }
    if (loser !== null) {
      room.state = forfeit(room.state, loser.color);
      affected.push(room);
    }
  }
  return affected;
}
