import { appendFileSync } from 'node:fs';
import { hashState } from './engine.ts';
import type { Color, GameState } from './engine.ts';

// E1-RF-11: default log path; overridable only through the MOVES_LOG environment variable.
export const DEFAULT_MOVES_LOG = './moves.jsonl';

export function resolveLogPath(env: Record<string, string | undefined>): string {
  const value = env.MOVES_LOG;
  return value !== undefined && value !== '' ? value : DEFAULT_MOVES_LOG;
}

// E1-RF-11, E1-RNF-01: synchronous JSONL append (ordering matters).
export class MoveLog {
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  private write(entry: Record<string, unknown>): void {
    appendFileSync(this.path, JSON.stringify(entry) + '\n', 'utf8');
  }

  // One line per valid move: {room,seq,color,col,state_hash}. `state` is the state AFTER the move.
  appendMove(room: string, color: Color, col: number, state: GameState): void {
    this.write({ room, seq: state.seq, color, col, state_hash: hashState(state) });
  }

  // Final line when a game ends: {room,seq,final:true,status,state_hash}.
  appendFinal(room: string, state: GameState): void {
    this.write({ room, seq: state.seq, final: true, status: state.status, state_hash: hashState(state) });
  }

  // Valid move: move line, plus the final line when the move ended the game (win or draw).
  recordMove(room: string, color: Color, col: number, state: GameState): void {
    this.appendMove(room, color, col, state);
    if (state.status !== 'playing') this.appendFinal(room, state);
  }
}
