// Sesiones, tokens, reloj inyectable y abandono por desconexión (E1-RF-08, E1-RNF-01).
// Todo el tiempo del dominio sale de un Clock inyectado; nunca se lee el reloj del sistema
// fuera de realClock(). El rate limiter (ratelimit.ts) usa su propio tiempo real.
import { randomBytes } from "node:crypto";
import { forfeit, otherColor } from "./engine.ts";
import type { Color } from "./engine.ts";
import { errorMessage } from "./protocol.ts";
import type { ErrorMessage } from "./protocol.ts";
import type { Member, Player, Room } from "./rooms.ts";

// E1-RF-08 (SPEC, clarify D-01): ventana de reconexión de 60 s medida con el reloj inyectado.
export const RECONNECT_MS = 60_000;

/** Reloj del dominio (clarify D-10). */
export interface Clock {
  now(): number;
}

/** Reloj manual para pruebas y para TEST_HOOKS=1 (__clock). */
export interface ManualClock extends Clock {
  advance(ms: number): void;
}

/** Reloj real de producción (milisegundos de época). */
export function realClock(): Clock {
  return { now: () => Date.now() };
}

/** Reloj manual que solo avanza con advance(ms). */
export function manualClock(start: number = 0): ManualClock {
  let t = start;
  return {
    now: () => t,
    advance(ms: number): void {
      if (!Number.isFinite(ms) || ms < 0) throw new RangeError("advance_ms inválido");
      t += ms;
    },
  };
}

/** Token de sesión: 32 hex de crypto.randomBytes(16) (clarify D-06). */
export function newToken(): string {
  return randomBytes(16).toString("hex");
}

/**
 * E1-RF-08: el socket del jugador se cerró. Queda connected:false y se fija el plazo
 * now()+RECONNECT_MS. Una petición de revancha pendiente se anula.
 */
export function markDisconnected(player: Player, clock: Clock): void {
  player.connected = false;
  player.deadline = clock.now() + RECONNECT_MS;
  player.rematch = false;
}

export type ResumeResult = { ok: true; room: Room; member: Member } | { ok: false; error: ErrorMessage };

/**
 * E1-RF-08: resume{room,token}. Re-enlaza al jugador si el token es suyo y sigue dentro
 * del plazo (o aún figura conectado: recarga de página antes de detectar el cierre).
 * Token incorrecto, sala desconocida o plazo vencido → invalid_message, sin cambiar nada.
 * main.ts debe llamar a tick() antes, para aplicar un forfeit ya vencido.
 */
export function resume(rooms: Map<string, Room>, code: string, token: string, clock: Clock): ResumeResult {
  const room = rooms.get(code.toUpperCase());
  if (room === undefined) return { ok: false, error: errorMessage("invalid_message") };
  const player = room.players.find((p) => p.token === token);
  if (player === undefined) return { ok: false, error: errorMessage("invalid_message") };
  if (!player.connected && (player.deadline === null || clock.now() > player.deadline)) {
    return { ok: false, error: errorMessage("invalid_message") };
  }
  player.connected = true;
  player.deadline = null;
  return {
    ok: true,
    room,
    member: { room: room.code, token: player.token, role: player.color, nick: player.nick },
  };
}

/** Efectos de tick(): partida perdida por abandono o sala cerrada por quedar vacía. */
export type TickEvent = { type: "forfeit"; room: Room; winner: Color } | { type: "closed"; code: string };

/**
 * E1-RF-08: evalúa los plazos contra clock.now(). Plazo vencido con partida en juego y
 * dos jugadores → status forfeit, winner = el otro color, turn null (tablero y seq intactos).
 * Una sala sin nadie conectado ni plazos pendientes se elimina. main.ts difunde cada forfeit
 * y escribe la línea final del registro.
 */
export function tick(rooms: Map<string, Room>, clock: Clock): TickEvent[] {
  const now = clock.now();
  const events: TickEvent[] = [];
  for (const room of [...rooms.values()]) {
    for (const p of room.players) {
      if (p.connected || p.deadline === null || now <= p.deadline) continue;
      p.deadline = null; // plazo vencido: el token ya no permite resume
      if (room.game.status === "playing" && room.players.length === 2) {
        const winner = otherColor(p.color);
        room.game = forfeit(room.game, winner);
        events.push({ type: "forfeit", room, winner });
      }
    }
    const empty =
      room.spectators.length === 0 && room.players.every((p) => !p.connected && p.deadline === null);
    if (empty) {
      rooms.delete(room.code);
      events.push({ type: "closed", code: room.code });
    }
  }
  return events;
}
