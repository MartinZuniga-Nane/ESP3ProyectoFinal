// Registro JSONL de jugadas (E1-RF-11, D-11).
// Append síncrono con fs.appendFileSync: el orden de las líneas es el orden de las jugadas.
import { appendFileSync } from 'node:fs';
import { stateHash } from './engine.ts';
import type { Color, GameState, Status } from './engine.ts';

// D-14: valor por defecto de MOVES_LOG.
export const DEFAULT_MOVES_LOG = './moves.jsonl';

export type FinalStatus = Exclude<Status, 'playing'>;

// E1-RF-11: una línea por jugada válida.
export interface MoveLine {
  room: string;
  seq: number;
  color: Color;
  col: number;
  state_hash: string;
}

// E1-RF-11: línea extra al terminar la partida (win, draw o forfeit).
export interface FinalLine {
  room: string;
  seq: number;
  final: true;
  status: FinalStatus;
  state_hash: string;
}

function appendLine(path: string, line: MoveLine | FinalLine): void {
  appendFileSync(path, JSON.stringify(line) + '\n', 'utf8');
}

// E1-RF-11: `state` es el estado resultante de la jugada de `color` en `col`.
export function appendMove(
  path: string,
  room: string,
  state: GameState,
  color: Color,
  col: number,
): MoveLine {
  const line: MoveLine = { room, seq: state.seq, color, col, state_hash: stateHash(state) };
  appendLine(path, line);
  return line;
}

// E1-RF-11 / E1-AC-11: el state_hash de esta línea es el SHA-256 del estado canónico final.
export function appendFinal(path: string, room: string, state: GameState): FinalLine {
  const status = state.status;
  if (status === 'playing') throw new Error('appendFinal requiere una partida terminada.');
  const line: FinalLine = { room, seq: state.seq, final: true, status, state_hash: stateHash(state) };
  appendLine(path, line);
  return line;
}
