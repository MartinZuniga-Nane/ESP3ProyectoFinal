// Estado del cliente (E1-RF-10, E1-RF-12): guarda el ultimo state autoritativo y los
// errores del servidor. NO calcula reglas: solo almacena lo que el servidor envia.

export type Color = 'R' | 'A';
export type Role = Color | 'spectator';
export type Status = 'playing' | 'win' | 'draw' | 'forfeit';
export type Cell = [number, number];

export interface PlayerInfo {
  nick: string;
  color: Color;
  connected: boolean;
}

export interface ServerState {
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

export interface SessionInfo {
  room: string;
  token: string;
  role: Role;
  nick: string;
}

export interface ServerError {
  code: string;
  text: string;
  at: number;
}

export type Connection = 'idle' | 'connecting' | 'open' | 'closed';

export interface Snapshot {
  connection: Connection;
  session: SessionInfo | null;
  state: ServerState | null;
  error: ServerError | null;
  // Instante (Date.now) en que se corto el socket estando en sala; null si hay conexion.
  disconnectedAt: number | null;
  // Ultimos mensajes del servidor (maximo LOG_SIZE), el mas reciente al final.
  log: string[];
}

// E1-RF-08: ventana de reconexion fijada por el enunciado; solo para mostrar la cuenta atras.
export const RECONNECT_WINDOW_MS = 60_000;
export const LOG_SIZE = 5;

// Mensajes humanos en espanol por codigo de error del servidor.
export const ERROR_TEXT: Record<string, string> = {
  not_your_turn: 'No es tu turno.',
  column_full: 'Esa columna está llena.',
  invalid_column: 'Esa columna no existe.',
  game_over: 'La partida ya terminó.',
  spectator_cannot_move: 'Los espectadores solo pueden mirar.',
  room_full: 'La sala está llena.',
  nick_invalid: 'El apodo debe tener entre 1 y 16 caracteres.',
  invalid_message: 'Mensaje no válido o sala inexistente.',
  rate_limited: 'Demasiados mensajes seguidos; espera un momento.',
};

export function errorText(code: string): string {
  return ERROR_TEXT[code] ?? 'Error del servidor (' + code + ').';
}

function isColor(v: unknown): v is Color {
  return v === 'R' || v === 'A';
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function parseSession(m: Record<string, unknown>): SessionInfo | null {
  const { room, token, role, nick } = m;
  if (typeof room !== 'string' || typeof token !== 'string' || typeof nick !== 'string') return null;
  if (role !== 'R' && role !== 'A' && role !== 'spectator') return null;
  return { room, token, role, nick };
}

function parseState(m: Record<string, unknown>): ServerState | null {
  const { room, seq, status, board, turn, winner, win_cells, players, spectators } = m;
  if (typeof room !== 'string' || typeof seq !== 'number') return null;
  if (status !== 'playing' && status !== 'win' && status !== 'draw' && status !== 'forfeit') return null;
  if (!Array.isArray(board) || !board.every((r) => typeof r === 'string')) return null;
  if (turn !== null && !isColor(turn)) return null;
  if (winner !== null && !isColor(winner)) return null;
  if (!Array.isArray(win_cells) || !Array.isArray(players) || typeof spectators !== 'number') return null;
  const cells: Cell[] = [];
  for (const c of win_cells) {
    if (!Array.isArray(c) || typeof c[0] !== 'number' || typeof c[1] !== 'number') return null;
    cells.push([c[0], c[1]]);
  }
  const list: PlayerInfo[] = [];
  for (const p of players) {
    if (!isRecord(p) || typeof p.nick !== 'string' || !isColor(p.color) || typeof p.connected !== 'boolean') return null;
    list.push({ nick: p.nick, color: p.color, connected: p.connected });
  }
  return {
    room,
    seq,
    status,
    board: board as string[],
    turn,
    winner,
    win_cells: cells,
    players: list,
    spectators,
  };
}

type Listener = (s: Snapshot) => void;

export class Store {
  private snap: Snapshot = {
    connection: 'idle',
    session: null,
    state: null,
    error: null,
    disconnectedAt: null,
    log: [],
  };
  private readonly listeners = new Set<Listener>();

  get(): Snapshot {
    return this.snap;
  }

  // Devuelve la funcion para darse de baja.
  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private set(patch: Partial<Snapshot>): void {
    this.snap = { ...this.snap, ...patch };
    for (const fn of [...this.listeners]) fn(this.snap);
  }

  private pushLog(line: string): string[] {
    return [...this.snap.log, line].slice(-LOG_SIZE);
  }

  setConnection(connection: Connection): void {
    let disconnectedAt = this.snap.disconnectedAt;
    if (connection === 'open') disconnectedAt = null;
    else if (connection === 'closed' && this.snap.session !== null && disconnectedAt === null) disconnectedAt = Date.now();
    this.set({ connection, disconnectedAt });
  }

  setSession(session: SessionInfo): void {
    this.set({ session, log: this.pushLog('session: ' + session.role) });
  }

  setState(state: ServerState): void {
    this.set({ state, error: null, log: this.pushLog('state: seq ' + state.seq + ' ' + state.status) });
  }

  setError(code: string): void {
    this.set({ error: { code, text: errorText(code), at: Date.now() }, log: this.pushLog('error: ' + code) });
  }

  clearError(): void {
    if (this.snap.error !== null) this.set({ error: null });
  }

  // Vuelve al lobby (sesion invalida o abandonada).
  clearRoom(): void {
    this.set({ session: null, state: null, disconnectedAt: null });
  }
}

export const store = new Store();

// Aplica un mensaje del servidor ya decodificado. Devuelve su tipo o null si se ignora.
export function applyServerMessage(data: unknown): 'session' | 'state' | 'error' | null {
  if (!isRecord(data)) return null;
  switch (data.type) {
    case 'session': {
      const s = parseSession(data);
      if (!s) return null;
      store.setSession(s);
      return 'session';
    }
    case 'state': {
      const st = parseState(data);
      if (!st) return null;
      store.setState(st);
      return 'state';
    }
    case 'error': {
      store.setError(typeof data.code === 'string' ? data.code : 'invalid_message');
      return 'error';
    }
    default:
      return null;
  }
}
