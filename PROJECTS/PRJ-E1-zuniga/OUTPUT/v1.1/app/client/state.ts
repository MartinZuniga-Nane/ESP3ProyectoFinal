// E1-RF-07, E1-RF-10: client mirror of the authoritative server messages.
// The client never computes game rules: it stores and renders what the server sends.

export type Color = 'R' | 'A';
export type Role = Color | 'spectator';
export type Status = 'playing' | 'win' | 'draw' | 'forfeit';
export type Cell = [number, number];

// E1-RF-08: reconnection window fixed by the SPEC (used only for the countdown shown to the user).
export const RECONNECT_WINDOW_MS = 60_000;

export interface PlayerInfo {
  nick: string;
  color: Color;
  connected: boolean;
}

export interface SessionMessage {
  type: 'session';
  room: string;
  token: string;
  role: Role;
  nick: string;
}

export interface StateMessage {
  type: 'state';
  room: string;
  seq: number;
  status: Status;
  board: string[];
  turn: Color | null;
  winner: Color | null;
  win_cells: Cell[];
  players: PlayerInfo[];
  spectators: number;
}

export interface ErrorMessage {
  type: 'error';
  code: string;
  message: string;
}

export type ServerMessage = SessionMessage | StateMessage | ErrorMessage;

export type ClientOut =
  | { type: 'create'; nick: string }
  | { type: 'join'; room: string; nick: string }
  | { type: 'move'; room: string; col: number }
  | { type: 'resume'; room: string; token: string }
  | { type: 'rematch'; room: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isColor(value: unknown): value is Color {
  return value === 'R' || value === 'A';
}

function readPlayers(value: unknown): PlayerInfo[] | null {
  if (!Array.isArray(value)) return null;
  const out: PlayerInfo[] = [];
  for (const p of value) {
    if (!isRecord(p)) return null;
    if (typeof p.nick !== 'string' || !isColor(p.color) || typeof p.connected !== 'boolean') return null;
    out.push({ nick: p.nick, color: p.color, connected: p.connected });
  }
  return out;
}

function readCells(value: unknown): Cell[] | null {
  if (!Array.isArray(value)) return null;
  const out: Cell[] = [];
  for (const c of value) {
    if (!Array.isArray(c) || c.length !== 2) return null;
    if (typeof c[0] !== 'number' || typeof c[1] !== 'number') return null;
    out.push([c[0], c[1]]);
  }
  return out;
}

// Shape-check one raw server message; returns null when it is not understood.
export function parseServerMessage(raw: string): ServerMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;

  switch (data.type) {
    case 'session': {
      const role = data.role;
      if (typeof data.room !== 'string' || typeof data.token !== 'string' || typeof data.nick !== 'string') {
        return null;
      }
      if (role !== 'R' && role !== 'A' && role !== 'spectator') return null;
      return { type: 'session', room: data.room, token: data.token, role, nick: data.nick };
    }
    case 'state': {
      const status = data.status;
      if (status !== 'playing' && status !== 'win' && status !== 'draw' && status !== 'forfeit') return null;
      if (typeof data.room !== 'string' || typeof data.seq !== 'number') return null;
      if (typeof data.spectators !== 'number') return null;
      if (!Array.isArray(data.board) || !data.board.every((r: unknown): r is string => typeof r === 'string')) {
        return null;
      }
      if (data.turn !== null && !isColor(data.turn)) return null;
      if (data.winner !== null && !isColor(data.winner)) return null;
      const cells = readCells(data.win_cells);
      const players = readPlayers(data.players);
      if (cells === null || players === null) return null;
      return {
        type: 'state',
        room: data.room,
        seq: data.seq,
        status,
        board: data.board.slice(),
        turn: data.turn,
        winner: data.winner,
        win_cells: cells,
        players,
        spectators: data.spectators,
      };
    }
    case 'error': {
      if (typeof data.code !== 'string') return null;
      const message = typeof data.message === 'string' ? data.message : '';
      return { type: 'error', code: data.code, message };
    }
    default:
      return null;
  }
}

// Board dimensions come from the server state (derived from the SPEC on the server), never hardcoded here.
export function boardSize(state: StateMessage): { rows: number; cols: number } {
  return { rows: state.board.length, cols: state.board.length > 0 ? state.board[0].length : 0 };
}

export type Listener = (store: Store) => void;

// Holds the last authoritative state and session. Pure storage: no rules are computed.
export class Store {
  state: StateMessage | null = null;
  session: SessionMessage | null = null;
  private readonly listeners: Set<Listener> = new Set();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this);
  }

  // Every state message is applied in arrival order (a rematch legitimately resets seq to 0).
  applyState(msg: StateMessage): void {
    this.state = msg;
    this.emit();
  }

  applySession(msg: SessionMessage): void {
    this.session = msg;
    this.emit();
  }

  reset(): void {
    this.state = null;
    this.session = null;
    this.emit();
  }
}
