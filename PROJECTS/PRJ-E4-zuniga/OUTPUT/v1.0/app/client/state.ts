// Client state: stores the last session/state received. It never computes game rules. (Ex-E4-RF-10, RF-12)

export type Color = 'N' | 'B';
export type Role = Color | 'spectator';
export type Status = 'playing' | 'win' | 'draw' | 'forfeit';

export interface PlayerInfo {
  nick: string;
  color: Color;
  connected: boolean;
}

export interface StateMessage {
  type: 'state';
  room: string;
  seq: number;
  status: Status;
  board: string[];
  turn: Color | null;
  winner: Color | null;
  scores: { B: number; N: number };
  legal_moves: Array<[number, number]>;
  passed: Color | null;
  players: PlayerInfo[];
  spectators: number;
}

export interface SessionMessage {
  type: 'session';
  room: string;
  token: string;
  role: Role;
  nick: string;
}

export interface ErrorMessage {
  type: 'error';
  code: string;
  message: string;
}

export type ServerMessage = StateMessage | SessionMessage | ErrorMessage;

// Ex-RF-08: reconnection window announced by the SPEC (display and retry limit only).
export const RECONNECT_WINDOW_MS = 60000;

// Human Spanish messages keyed by server error code.
export const ERROR_TEXT: Record<string, string> = {
  not_your_turn: 'No es tu turno.',
  cell_occupied: 'Esa casilla ya tiene una ficha.',
  illegal_move: 'Jugada no permitida: tienes que capturar al menos una ficha rival.',
  invalid_cell: 'Esa casilla esta fuera del tablero.',
  game_over: 'La partida ya termino.',
  spectator_cannot_move: 'Los espectadores no pueden jugar.',
  room_full: 'La sala esta llena.',
  nick_invalid: 'El apodo debe tener entre 1 y 16 caracteres.',
  invalid_message: 'El servidor no pudo procesar ese mensaje (revisa el codigo de sala).',
  rate_limited: 'Demasiados mensajes: espera un momento.',
};

export function humanError(code: string): string {
  return ERROR_TEXT[code] ?? 'Ocurrio un error inesperado.';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Shape check only; returns null for anything that is not a known server message.
export function parseServerMessage(raw: unknown): ServerMessage | null {
  if (typeof raw !== 'string') return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data) || typeof data.type !== 'string') return null;
  if (data.type === 'state') {
    if (typeof data.room !== 'string' || typeof data.seq !== 'number') return null;
    if (!Array.isArray(data.board) || !Array.isArray(data.legal_moves) || !Array.isArray(data.players)) return null;
    if (!isRecord(data.scores)) return null;
    return data as unknown as StateMessage;
  }
  if (data.type === 'session') {
    if (typeof data.room !== 'string' || typeof data.token !== 'string') return null;
    if (typeof data.role !== 'string' || typeof data.nick !== 'string') return null;
    return data as unknown as SessionMessage;
  }
  if (data.type === 'error') {
    if (typeof data.code !== 'string') return null;
    return { type: 'error', code: data.code, message: typeof data.message === 'string' ? data.message : '' };
  }
  return null;
}

export type ConnectionState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';
export type StoreEvent = 'session' | 'state' | 'error' | 'connection' | 'rematch';
export type Listener = (event: StoreEvent) => void;

const LOG_LIMIT = 5;

export class Store {
  session: SessionMessage | null = null;
  state: StateMessage | null = null;
  connection: ConnectionState = 'idle';
  // Epoch ms (Date.now) when the reconnection window ends; null when not reconnecting.
  reconnectDeadline: number | null = null;
  lastError: { code: string; text: string } | null = null;
  rematchSent = false;
  log: string[] = [];
  private readonly listeners = new Set<Listener>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: StoreEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  private pushLog(line: string): void {
    this.log.push(line);
    if (this.log.length > LOG_LIMIT) this.log.splice(0, this.log.length - LOG_LIMIT);
  }

  // Applies an authoritative server message as it comes.
  apply(msg: ServerMessage): void {
    if (msg.type === 'session') {
      this.session = msg;
      this.rematchSent = false;
      this.pushLog('session: ' + msg.role);
      this.emit('session');
    } else if (msg.type === 'state') {
      this.state = msg;
      if (msg.status === 'playing') this.rematchSent = false;
      this.pushLog('state: seq ' + msg.seq + ' (' + msg.status + ')');
      this.emit('state');
    } else {
      this.lastError = { code: msg.code, text: humanError(msg.code) };
      this.pushLog('error: ' + msg.code);
      this.emit('error');
    }
  }

  setConnection(connection: ConnectionState, deadline: number | null = null): void {
    this.connection = connection;
    this.reconnectDeadline = connection === 'reconnecting' ? deadline : null;
    this.emit('connection');
  }

  markRematchSent(): void {
    this.rematchSent = true;
    this.emit('rematch');
  }

  // Back to the lobby.
  reset(): void {
    this.session = null;
    this.state = null;
    this.lastError = null;
    this.rematchSent = false;
    this.log = [];
    this.connection = 'idle';
    this.reconnectDeadline = null;
    this.emit('connection');
  }
}
