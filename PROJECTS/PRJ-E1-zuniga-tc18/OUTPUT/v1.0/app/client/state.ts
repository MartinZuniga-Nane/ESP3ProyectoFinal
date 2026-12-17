// Almacén del cliente (E1-RF-10, E1-RF-12): guarda el último state, el último session y los
// 5 últimos mensajes del servidor, y avisa a sus suscriptores. NO contiene lógica de reglas:
// el estado autoritativo llega del servidor y aquí solo se valida su forma (product_contract).

export type Color = "R" | "A";
export type Role = Color | "spectator";
export type Status = "playing" | "win" | "draw" | "forfeit";
export type Cell = [number, number];

/** Jugador tal como llega en state.players. */
export interface PlayerView {
  nick: string;
  color: Color;
  connected: boolean;
}

/** {type:session,room,token,role,nick}: solo al cliente afectado, antes de su primer state. */
export interface SessionMessage {
  type: "session";
  room: string;
  token: string;
  role: Role;
  nick: string;
}

/** Estado completo difundido a toda la sala (E1-RF-07). board[0] es la fila superior. */
export interface StateMessage {
  type: "state";
  room: string;
  seq: number;
  status: Status;
  board: string[];
  turn: Color | null;
  winner: Color | null;
  win_cells: Cell[];
  players: PlayerView[];
  spectators: number;
}

/** Error dirigido solo al emisor (E1-RF-04). */
export interface ErrorMessage {
  type: "error";
  code: string;
  message: string;
}

export type ServerMessage = SessionMessage | StateMessage | ErrorMessage;

/** Registro de transparencia: últimos 5 mensajes del servidor (skill game_ui). */
export const LOG_SIZE = 5;

export interface LogEntry {
  id: number;
  /** Instante local de recepción (solo presentación). */
  at: number;
  message: ServerMessage;
}

export interface Snapshot {
  readonly session: SessionMessage | null;
  readonly state: StateMessage | null;
  readonly log: readonly LogEntry[];
}

/** `last` es el mensaje que provocó el aviso, o null tras reset(). */
export type Listener = (snap: Snapshot, last: ServerMessage | null) => void;

export interface Store {
  snapshot(): Snapshot;
  apply(msg: ServerMessage): void;
  reset(): void;
  subscribe(fn: Listener): () => void;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isStr(v: unknown): v is string {
  return typeof v === "string";
}

function isInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v);
}

function isColor(v: unknown): v is Color {
  return v === "R" || v === "A";
}

function isRole(v: unknown): v is Role {
  return isColor(v) || v === "spectator";
}

function isStatus(v: unknown): v is Status {
  return v === "playing" || v === "win" || v === "draw" || v === "forfeit";
}

function isColorOrNull(v: unknown): v is Color | null {
  return v === null || isColor(v);
}

function isCell(v: unknown): v is Cell {
  return Array.isArray(v) && v.length === 2 && isInt(v[0]) && isInt(v[1]);
}

function toPlayer(v: unknown): PlayerView | null {
  if (!isObj(v)) return null;
  const { nick, color, connected } = v;
  if (!isStr(nick) || !isColor(color) || typeof connected !== "boolean") return null;
  return { nick, color, connected };
}

function toState(o: Record<string, unknown>): StateMessage | null {
  const { room, seq, status, board, turn, winner, win_cells, players, spectators } = o;
  if (!isStr(room) || !isInt(seq) || seq < 0 || !isStatus(status)) return null;
  if (!Array.isArray(board) || !board.every(isStr)) return null;
  if (!isColorOrNull(turn) || !isColorOrNull(winner)) return null;
  if (!Array.isArray(win_cells) || !win_cells.every(isCell)) return null;
  if (!Array.isArray(players) || !isInt(spectators) || spectators < 0) return null;
  const views: PlayerView[] = [];
  for (const p of players) {
    const view = toPlayer(p);
    if (view === null) return null;
    views.push(view);
  }
  return {
    type: "state",
    room,
    seq,
    status,
    board: board.slice(),
    turn,
    winner,
    win_cells: win_cells.map((c): Cell => [c[0], c[1]]),
    players: views,
    spectators,
  };
}

/**
 * Valida la FORMA de un mensaje del servidor (no sus reglas) y devuelve una copia limpia.
 * Texto no JSON, tipo desconocido o campos con tipo incorrecto → null.
 */
export function parseServerMessage(text: string): ServerMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(data)) return null;
  switch (data.type) {
    case "session": {
      const { room, token, role, nick } = data;
      if (!isStr(room) || !isStr(token) || !isRole(role) || !isStr(nick)) return null;
      return { type: "session", room, token, role, nick };
    }
    case "state":
      return toState(data);
    case "error": {
      const { code, message } = data;
      if (!isStr(code)) return null;
      return { type: "error", code, message: isStr(message) ? message : "" };
    }
    default:
      return null;
  }
}

/** Crea el almacén. Solo guarda; la presentación (board.ts, main.ts) decide qué pintar. */
export function createStore(): Store {
  let session: SessionMessage | null = null;
  let state: StateMessage | null = null;
  let log: LogEntry[] = [];
  let nextId = 1;
  const listeners = new Set<Listener>();

  const snapshot = (): Snapshot => ({ session, state, log: log.slice() });

  const notify = (last: ServerMessage | null): void => {
    const snap = snapshot();
    for (const fn of [...listeners]) {
      try {
        fn(snap, last);
      } catch (err: unknown) {
        // Un suscriptor que falla no impide que los demás reciban el estado.
        console.error("error en suscriptor del estado:", err);
      }
    }
  };

  return {
    snapshot,
    apply(msg: ServerMessage): void {
      if (msg.type === "session") session = msg;
      else if (msg.type === "state") state = msg; // E1-RF-07: el último state es la verdad.
      log = [...log, { id: nextId++, at: Date.now(), message: msg }].slice(-LOG_SIZE);
      notify(msg);
    },
    reset(): void {
      session = null;
      state = null;
      log = [];
      notify(null);
    },
    subscribe(fn: Listener): () => void {
      listeners.add(fn);
      return (): void => {
        listeners.delete(fn);
      };
    },
  };
}
