// Estado del cliente (E1-RF-10): último state autoritativo, sesión/rol y los 5 últimos mensajes.
// El cliente NO calcula reglas: solo guarda lo que envía el servidor y avisa a los suscriptores.
// Las dimensiones del tablero salen de state.board (E1-RF-03), nunca de literales.

export type Color = 'R' | 'A';
export type Role = Color | 'spectator';
export type Status = 'playing' | 'win' | 'draw' | 'forfeit';
export type CellPos = [number, number];

export interface PlayerInfo {
  nick: string;
  color: Color;
  connected: boolean;
}

// Mensajes servidor → cliente del contrato (product_contract).
export interface StateMessage {
  type: 'state';
  room: string;
  seq: number;
  status: Status;
  board: string[];
  turn: Color | null;
  winner: Color | null;
  win_cells: CellPos[];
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

export type ConnectionStatus = 'idle' | 'connecting' | 'open' | 'reconnecting';

// game_ui: registro compacto con los últimos 5 mensajes del servidor.
export const LOG_SIZE = 5;

export interface LogEntry {
  at: number;
  type: ServerMessage['type'];
  text: string;
}

export interface Snapshot {
  readonly state: StateMessage | null;
  readonly session: SessionMessage | null;
  readonly connection: ConnectionStatus;
  // E1-RF-08: instante (Date.now) en que vence la ventana de reconexión; null si no aplica.
  readonly reconnectDeadline: number | null;
  // E1-RF-08: el servidor rechazó la reanudación (plazo vencido o sala cerrada).
  readonly sessionExpired: boolean;
  readonly lastError: ErrorMessage | null;
  // E1-RF-09: este cliente ya pidió revancha en la partida terminada actual.
  readonly rematchSent: boolean;
  readonly log: readonly LogEntry[];
}

export type StoreEvent =
  | { kind: 'state'; state: StateMessage }
  | { kind: 'session'; session: SessionMessage }
  | { kind: 'error'; error: ErrorMessage }
  | { kind: 'connection'; connection: ConnectionStatus }
  | { kind: 'rematch' }
  | { kind: 'expired' }
  | { kind: 'reset' };

export type Listener = (snapshot: Snapshot, event: StoreEvent) => void;

export interface Store {
  snapshot(): Snapshot;
  subscribe(listener: Listener): () => void;
  receive(message: ServerMessage): void;
  setConnection(connection: ConnectionStatus, deadline: number | null): void;
  markRematchSent(): void;
  expireSession(): void;
  reset(): void;
}

// Textos en castellano para el registro y la interfaz (siempre se pintan con textContent).
export const COLOR_NAME: Readonly<Record<Color, string>> = { R: 'Rojo', A: 'Amarillo' };
export const STATUS_TEXT: Readonly<Record<Status, string>> = {
  playing: 'en juego',
  win: 'victoria',
  draw: 'empate',
  forfeit: 'abandono',
};
export const ROLE_TEXT: Readonly<Record<Role, string>> = {
  R: 'rojo',
  A: 'amarillo',
  spectator: 'espectador',
};

// --- Validación defensiva de lo que llega por el socket ---

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isColor(value: unknown): value is Color {
  return value === 'R' || value === 'A';
}

function isRole(value: unknown): value is Role {
  return isColor(value) || value === 'spectator';
}

function isStatus(value: unknown): value is Status {
  return value === 'playing' || value === 'win' || value === 'draw' || value === 'forfeit';
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isCell(value: unknown): value is CellPos {
  return Array.isArray(value) && value.length === 2 && isCount(value[0]) && isCount(value[1]);
}

function isPlayer(value: unknown): value is PlayerInfo {
  return (
    isRecord(value) &&
    isString(value.nick) &&
    isColor(value.color) &&
    typeof value.connected === 'boolean'
  );
}

function parseState(data: Record<string, unknown>): StateMessage | null {
  const { room, seq, status, board, turn, winner, players, spectators } = data;
  const cells = data.win_cells;
  if (!isString(room) || !isCount(seq) || !isStatus(status) || !isCount(spectators)) return null;
  if (!Array.isArray(board) || !board.every(isString)) return null;
  if (!(turn === null || isColor(turn)) || !(winner === null || isColor(winner))) return null;
  if (!Array.isArray(cells) || !cells.every(isCell)) return null;
  if (!Array.isArray(players) || !players.every(isPlayer)) return null;
  return {
    type: 'state',
    room,
    seq,
    status,
    board: board.slice(),
    turn,
    winner,
    win_cells: cells.map((cell): CellPos => [cell[0], cell[1]]),
    players: players.map((p): PlayerInfo => ({ nick: p.nick, color: p.color, connected: p.connected })),
    spectators,
  };
}

// Convierte el texto recibido en un mensaje tipado; null si no respeta el contrato.
export function parseServerMessage(text: string): ServerMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;
  switch (data.type) {
    case 'state':
      return parseState(data);
    case 'session': {
      const { room, token, role, nick } = data;
      if (!isString(room) || !isString(token) || !isRole(role) || !isString(nick)) return null;
      return { type: 'session', room, token, role, nick };
    }
    case 'error': {
      const { code, message } = data;
      if (!isString(code)) return null;
      return { type: 'error', code, message: isString(message) ? message : '' };
    }
    default:
      return null;
  }
}

// --- Lecturas del último state (solo presentación, sin reglas) ---

// E1-RF-03: filas = board.length; columnas = longitud de la primera fila.
export function boardRows(state: StateMessage): number {
  return state.board.length;
}

export function boardCols(state: StateMessage): number {
  return state.board.length === 0 ? 0 : state.board[0].length;
}

export function cellAt(state: StateMessage, row: number, col: number): string {
  const line = state.board[row];
  return line === undefined ? '' : line.charAt(col);
}

// E1-RF-10: celdas ganadoras tal como las envía el servidor.
export function isWinCell(state: StateMessage, row: number, col: number): boolean {
  return state.win_cells.some((cell) => cell[0] === row && cell[1] === col);
}

export function playerOf(state: StateMessage, color: Color): PlayerInfo | undefined {
  return state.players.find((p) => p.color === color);
}

export function myRole(snapshot: Snapshot): Role | null {
  return snapshot.session === null ? null : snapshot.session.role;
}

// Compara el turno autoritativo con el rol propio; no decide nada sobre la jugada.
export function isMyTurn(snapshot: Snapshot): boolean {
  const { state, session } = snapshot;
  return state !== null && session !== null && state.status === 'playing' && state.turn === session.role;
}

// E1-RF-08: milisegundos que quedan de la ventana de reconexión (para el toast).
export function reconnectRemainingMs(snapshot: Snapshot, at: number): number {
  return snapshot.reconnectDeadline === null ? 0 : Math.max(0, snapshot.reconnectDeadline - at);
}

function describe(message: ServerMessage): string {
  switch (message.type) {
    case 'state':
      return 'Estado #' + message.seq + ' · ' + STATUS_TEXT[message.status];
    case 'session':
      return 'Sesión · ' + ROLE_TEXT[message.role];
    case 'error':
      return 'Error · ' + message.code;
  }
}

function initialSnapshot(): Snapshot {
  return {
    state: null,
    session: null,
    connection: 'idle',
    reconnectDeadline: null,
    sessionExpired: false,
    lastError: null,
    rematchSent: false,
    log: [],
  };
}

// Store observable: cada cambio crea un Snapshot nuevo y avisa a todos los suscriptores.
export function createStore(now: () => number = () => Date.now()): Store {
  let snap: Snapshot = initialSnapshot();
  const listeners = new Set<Listener>();

  function commit(next: Snapshot, event: StoreEvent): void {
    snap = next;
    for (const listener of [...listeners]) {
      try {
        listener(snap, event);
      } catch (err) {
        console.error('Error en un suscriptor del estado:', err);
      }
    }
  }

  function withLog(message: ServerMessage): readonly LogEntry[] {
    const entry: LogEntry = { at: now(), type: message.type, text: describe(message) };
    return [...snap.log, entry].slice(-LOG_SIZE);
  }

  return {
    snapshot(): Snapshot {
      return snap;
    },
    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    receive(message: ServerMessage): void {
      switch (message.type) {
        case 'session': {
          // D-05 / E1-RF-09: session nuevo (crear, unirse, reanudar o revancha) fija el rol.
          const sameRoom = snap.state !== null && snap.state.room === message.room;
          commit(
            {
              ...snap,
              session: message,
              state: sameRoom ? snap.state : null,
              sessionExpired: false,
              rematchSent: false,
              log: withLog(message),
            },
            { kind: 'session', session: message },
          );
          return;
        }
        case 'state': {
          // E1-RF-07: el último state autoritativo de la sala propia reemplaza al anterior.
          if (snap.session !== null && message.room !== snap.session.room) return;
          commit(
            {
              ...snap,
              state: message,
              rematchSent: message.status === 'playing' ? false : snap.rematchSent,
              log: withLog(message),
            },
            { kind: 'state', state: message },
          );
          return;
        }
        case 'error': {
          // E1-RF-04: un error nunca cambia el estado de la partida; solo se informa.
          commit({ ...snap, lastError: message, log: withLog(message) }, { kind: 'error', error: message });
          return;
        }
      }
    },
    setConnection(connection: ConnectionStatus, deadline: number | null): void {
      commit({ ...snap, connection, reconnectDeadline: deadline }, { kind: 'connection', connection });
    },
    markRematchSent(): void {
      commit({ ...snap, rematchSent: true }, { kind: 'rematch' });
    },
    expireSession(): void {
      commit(
        { ...snap, session: null, sessionExpired: true, reconnectDeadline: null, rematchSent: false },
        { kind: 'expired' },
      );
    },
    reset(): void {
      commit({ ...initialSnapshot(), connection: snap.connection }, { kind: 'reset' });
    },
  };
}
