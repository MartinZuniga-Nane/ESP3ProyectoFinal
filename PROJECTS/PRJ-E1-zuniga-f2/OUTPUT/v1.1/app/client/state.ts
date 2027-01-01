// Estado del cliente (E1-RF-10, E1-RF-12). Guarda el último `state` autoritativo y el `session`.
// NO calcula reglas: solo valida la forma de los mensajes del servidor y los conserva.

export type Color = 'R' | 'A';
export type Role = Color | 'spectator';
export type Status = 'playing' | 'win' | 'draw' | 'forfeit';
export type CellPos = [number, number];

export interface PlayerInfo {
  nick: string;
  color: Color;
  connected: boolean;
}

export interface SessionMsg {
  type: 'session';
  room: string;
  token: string;
  role: Role;
  nick: string;
}

export interface GameStateMsg {
  type: 'state';
  room: string;
  seq: number;
  status: Status;
  board: string[]; // board[0] es la fila superior
  turn: Color | null;
  winner: Color | null;
  win_cells: CellPos[];
  players: PlayerInfo[];
  spectators: number;
}

export interface ErrorMsg {
  type: 'error';
  code: string;
  message: string;
}

export type ServerMessage = SessionMsg | GameStateMsg | ErrorMsg;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isColor(v: unknown): v is Color {
  return v === 'R' || v === 'A';
}

function isStatus(v: unknown): v is Status {
  return v === 'playing' || v === 'win' || v === 'draw' || v === 'forfeit';
}

function parsePlayers(v: unknown): PlayerInfo[] | null {
  if (!Array.isArray(v)) return null;
  const out: PlayerInfo[] = [];
  for (const p of v) {
    if (!isRecord(p)) return null;
    const nick = p['nick'];
    const color = p['color'];
    const connected = p['connected'];
    if (typeof nick !== 'string' || !isColor(color) || typeof connected !== 'boolean') return null;
    out.push({ nick, color, connected });
  }
  return out;
}

function parseCells(v: unknown): CellPos[] | null {
  if (!Array.isArray(v)) return null;
  const out: CellPos[] = [];
  for (const c of v) {
    if (!Array.isArray(c) || c.length !== 2) return null;
    const r: unknown = c[0];
    const k: unknown = c[1];
    if (typeof r !== 'number' || typeof k !== 'number') return null;
    out.push([r, k]);
  }
  return out;
}

function parseSession(d: Record<string, unknown>): SessionMsg | null {
  const { room, token, role, nick } = d;
  if (typeof room !== 'string' || typeof token !== 'string' || typeof nick !== 'string') return null;
  if (role !== 'R' && role !== 'A' && role !== 'spectator') return null;
  return { type: 'session', room, token, role, nick };
}

function parseState(d: Record<string, unknown>): GameStateMsg | null {
  const { room, seq, status, board, turn, winner, spectators } = d;
  if (typeof room !== 'string' || typeof seq !== 'number' || !isStatus(status)) return null;
  if (!Array.isArray(board) || !board.every((r) => typeof r === 'string')) return null;
  if (turn !== null && !isColor(turn)) return null;
  if (winner !== null && !isColor(winner)) return null;
  if (typeof spectators !== 'number') return null;
  const cells = parseCells(d['win_cells']);
  const players = parsePlayers(d['players']);
  if (!cells || !players) return null;
  return {
    type: 'state',
    room,
    seq,
    status,
    board: board as string[],
    turn,
    winner,
    win_cells: cells,
    players,
    spectators,
  };
}

// Devuelve null si el texto no es un mensaje del servidor bien formado.
export function parseServerMessage(raw: string): ServerMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;
  switch (data['type']) {
    case 'session':
      return parseSession(data);
    case 'state':
      return parseState(data);
    case 'error': {
      const { code, message } = data;
      if (typeof code !== 'string' || typeof message !== 'string') return null;
      return { type: 'error', code, message };
    }
    default:
      return null;
  }
}

// Dimensiones tomadas del estado autoritativo (nada escrito a mano en el cliente).
export function boardSize(state: GameStateMsg | null): { rows: number; cols: number } {
  if (!state || state.board.length === 0) return { rows: 0, cols: 0 };
  return { rows: state.board.length, cols: state.board[0]!.length };
}

const STORAGE_KEY = 'c4.session';

export type Listener = () => void;

export class Store {
  session: SessionMsg | null = null;
  state: GameStateMsg | null = null;
  private readonly listeners = new Set<Listener>();

  constructor() {
    this.session = Store.load();
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  // El servidor reenvía session en reanudación y en revancha (rol nuevo, mismo token).
  setSession(s: SessionMsg): void {
    this.session = s;
    Store.save(s);
    this.emit();
  }

  // Se adopta tal cual el último state recibido: el servidor es la única autoridad.
  setState(s: GameStateMsg): void {
    this.state = s;
    this.emit();
  }

  clear(): void {
    this.session = null;
    this.state = null;
    Store.save(null);
    this.emit();
  }

  private emit(): void {
    for (const fn of [...this.listeners]) fn();
  }

  private static load(): SessionMsg | null {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const msg = parseServerMessage(raw);
      return msg && msg.type === 'session' ? msg : null;
    } catch {
      return null;
    }
  }

  private static save(s: SessionMsg | null): void {
    try {
      if (s) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(s));
      else sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Sin almacenamiento disponible: la reanudación tras recargar no estará disponible.
    }
  }
}
