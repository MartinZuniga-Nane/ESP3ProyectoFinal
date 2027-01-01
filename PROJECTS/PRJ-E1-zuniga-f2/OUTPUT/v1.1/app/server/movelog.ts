// Registro JSONL de jugadas (E1-RF-11). Append síncrono para conservar el orden de las líneas.
import { appendFileSync } from 'node:fs';
import type { Color, Status } from './engine.ts';

// Línea por jugada válida.
export interface MoveEntry {
  room: string;
  seq: number;
  color: Color;
  col: number;
  state_hash: string;
}

// Línea final al terminar la partida (win, draw o forfeit).
export interface FinalEntry {
  room: string;
  seq: number;
  final: true;
  status: Status;
  state_hash: string;
}

export interface MoveLog {
  appendMove(entry: MoveEntry): void;
  appendFinal(entry: FinalEntry): void;
}

export const DEFAULT_MOVES_LOG = './moves.jsonl';

export class FileMoveLog implements MoveLog {
  private readonly path: string;

  // Ruta: argumento, si no MOVES_LOG, si no ./moves.jsonl.
  constructor(path?: string) {
    this.path = path || process.env['MOVES_LOG'] || DEFAULT_MOVES_LOG;
  }

  appendMove(e: MoveEntry): void {
    this.write({ room: e.room, seq: e.seq, color: e.color, col: e.col, state_hash: e.state_hash });
  }

  appendFinal(e: FinalEntry): void {
    this.write({ room: e.room, seq: e.seq, final: true, status: e.status, state_hash: e.state_hash });
  }

  private write(obj: object): void {
    appendFileSync(this.path, JSON.stringify(obj) + '\n', 'utf8');
  }
}
