// Synchronous JSONL move log. (Ex-E4-RF-11)
import { appendFileSync } from 'node:fs';
import type { Color, Status } from './engine.ts';

export const DEFAULT_MOVES_LOG = './moves.jsonl';

export function resolveLogPath(env: Record<string, string | undefined> = process.env): string {
  const path = env.MOVES_LOG;
  return path !== undefined && path !== '' ? path : DEFAULT_MOVES_LOG;
}

export interface MoveRecord {
  room: string;
  seq: number;
  color: Color;
  row: number;
  col: number;
  state_hash: string;
}

export interface FinalRecord {
  room: string;
  seq: number;
  final: true;
  status: Status;
  state_hash: string;
}

// Key order is fixed: room, seq, color, row, col, state_hash.
export function moveLine(record: MoveRecord): string {
  return JSON.stringify({
    room: record.room,
    seq: record.seq,
    color: record.color,
    row: record.row,
    col: record.col,
    state_hash: record.state_hash,
  }) + '\n';
}

// Key order is fixed: room, seq, final, status, state_hash.
export function finalLine(record: { room: string; seq: number; status: Status; state_hash: string }): string {
  return JSON.stringify({
    room: record.room,
    seq: record.seq,
    final: true,
    status: record.status,
    state_hash: record.state_hash,
  }) + '\n';
}

export class MoveLog {
  private readonly path: string;

  constructor(path: string = resolveLogPath()) {
    this.path = path;
  }

  // One line per valid move; synchronous so ordering is preserved.
  appendMove(record: MoveRecord): void {
    appendFileSync(this.path, moveLine(record), 'utf8');
  }

  // One extra line when a game ends.
  appendFinal(record: { room: string; seq: number; status: Status; state_hash: string }): void {
    appendFileSync(this.path, finalLine(record), 'utf8');
  }
}
