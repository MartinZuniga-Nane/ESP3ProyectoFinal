// Registro JSONL de jugadas (E1-RF-11, E1-AC-11). Escritura síncrona con appendFileSync:
// el orden de las líneas es el orden de las jugadas. El hash sale de engine.stateHash.
import { appendFileSync } from "node:fs";
import { stateHash } from "./engine.ts";
import type { Color, Game, Status } from "./engine.ts";

/** Línea por jugada válida: {room,seq,color,col,state_hash}. */
export interface MoveLine {
  room: string;
  seq: number;
  color: Color;
  col: number;
  state_hash: string;
}

/** Línea de cierre de partida: {room,seq,final:true,status,state_hash}. */
export interface FinalLine {
  room: string;
  seq: number;
  final: true;
  status: Exclude<Status, "playing">;
  state_hash: string;
}

export interface MoveLog {
  /** Ruta del archivo JSONL (MOVES_LOG). */
  readonly path: string;
  /**
   * Registra una jugada válida ya aplicada (`game` es el estado resultante). Si la jugada
   * terminó la partida (win o draw), añade además la línea final.
   */
  move(room: string, color: Color, col: number, game: Game): void;
  /** Línea final de una partida terminada (win, draw o forfeit); no hace nada si sigue en juego. */
  final(room: string, game: Game): void;
}

/** E1-RF-11: crea el registro sobre `path`. */
export function createMoveLog(path: string): MoveLog {
  const write = (line: MoveLine | FinalLine): void => {
    appendFileSync(path, JSON.stringify(line) + "\n", "utf8");
  };
  const final = (room: string, game: Game): void => {
    if (game.status === "playing") return;
    write({ room, seq: game.seq, final: true, status: game.status, state_hash: stateHash(game) });
  };
  return {
    path,
    move(room: string, color: Color, col: number, game: Game): void {
      write({ room, seq: game.seq, color, col, state_hash: stateHash(game) });
      final(room, game);
    },
    final,
  };
}
