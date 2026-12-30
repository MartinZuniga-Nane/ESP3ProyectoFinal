// Registro JSONL sincrono de jugadas (E1-RF-11).
// Una linea por jugada valida y una linea final al terminar la partida.
import { appendFileSync } from 'node:fs';
import { stateHash } from './engine.ts';
import type { Color, GameState, Status } from './engine.ts';

// E1-RF-11: ruta por defecto cuando MOVES_LOG no esta definida.
export const DEFAULT_MOVES_LOG = './moves.jsonl';

export interface MoveLine {
  room: string;
  seq: number;
  color: Color;
  col: number;
  state_hash: string;
}

export interface FinalLine {
  room: string;
  seq: number;
  final: true;
  status: Status;
  state_hash: string;
}

// {room, seq, color, col, state_hash}; el estado ya incluye la jugada aplicada.
export function moveLine(room: string, color: Color, col: number, state: GameState): MoveLine {
  return { room, seq: state.seq, color, col, state_hash: stateHash(state) };
}

// {room, seq, final:true, status, state_hash}.
export function finalLine(room: string, state: GameState): FinalLine {
  return { room, seq: state.seq, final: true, status: state.status, state_hash: stateHash(state) };
}

export class MoveLog {
  readonly path: string;

  constructor(path: string = DEFAULT_MOVES_LOG) {
    this.path = path;
  }

  // Jugada valida: una linea.
  move(room: string, color: Color, col: number, state: GameState): void {
    this.append(moveLine(room, color, col, state));
  }

  // Fin de partida (win, draw o forfeit): linea final.
  end(room: string, state: GameState): void {
    this.append(finalLine(room, state));
  }

  // Escritura sincrona: el orden de las lineas es el orden de aplicacion.
  private append(line: MoveLine | FinalLine): void {
    appendFileSync(this.path, JSON.stringify(line) + '\n', 'utf8');
  }
}
