// Composición del servidor (E1-RF-04, E1-RF-07, E1-RF-08, E1-RF-09, E1-RF-11, E1-RNF-02, E1-RNF-03):
// HTTP (http.ts) + WebSocket en /ws. Cada mensaje se procesa de forma síncrona dentro del
// handler de ws y se difunde el estado completo a toda la sala (nunca deltas).
import { realpathSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import type { RawData } from "ws";
import { applyMove } from "./engine.ts";
import { createHttpHandler } from "./http.ts";
import { createMoveLog } from "./movelog.ts";
import { errorMessage, parseMessage, validateMove } from "./protocol.ts";
import type { ClientMessage, ErrorMessage, Role } from "./protocol.ts";
import { createLimiter } from "./ratelimit.ts";
import type { Limiter } from "./ratelimit.ts";
import { createRoom, findMember, joinRoom, leave, publicPlayers, requestRematch, spectatorCount } from "./rooms.ts";
import type { Member, Room } from "./rooms.ts";
import { manualClock, realClock, resume, tick } from "./sessions.ts";
import type { Clock, ManualClock } from "./sessions.ts";

/** Configuración del proceso (clarify D-04): solo PORT, HOST, MOVES_LOG y TEST_HOOKS. */
export interface ServerConfig {
  port: number;
  host: string;
  movesLog: string;
  testHooks: boolean;
  /** Directorio del cliente: WORK/client en producción; configurable solo desde pruebas. */
  clientDir: string;
}

export const DEFAULT_PORT = 8080;
export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_MOVES_LOG = "./moves.jsonl";
export const CLIENT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "client");
/** Tamaño máximo de un mensaje WebSocket (los del contrato ocupan unos cientos de bytes). */
const MAX_PAYLOAD = 16 * 1024;
/** Cadencia con la que el reloj real evalúa los plazos de reconexión (E1-RF-08). */
const TICK_INTERVAL_MS = 500;

/** Lee PORT (8080), HOST (127.0.0.1), MOVES_LOG (./moves.jsonl) y TEST_HOOKS=1. */
export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const rawPort = env.PORT;
  const port = rawPort === undefined || rawPort.trim() === "" ? DEFAULT_PORT : Number(rawPort);
  return {
    port: Number.isInteger(port) && port >= 0 && port <= 65535 ? port : DEFAULT_PORT,
    host: env.HOST !== undefined && env.HOST !== "" ? env.HOST : DEFAULT_HOST,
    movesLog: resolve(env.MOVES_LOG !== undefined && env.MOVES_LOG !== "" ? env.MOVES_LOG : DEFAULT_MOVES_LOG),
    testHooks: env.TEST_HOOKS === "1",
    clientDir: CLIENT_DIR,
  };
}

export interface RunningServer {
  server: Server;
  host: string;
  port: number;
  close(): Promise<void>;
}

/** Conexión WebSocket y su vínculo (código de sala + token) con una sala. */
interface Conn {
  ws: WebSocket;
  limiter: Limiter;
  room: string | null;
  token: string | null;
}

/** Arranca HTTP + WS. Con port 0 escucha en un puerto efímero (pruebas). */
export async function startServer(options: Partial<ServerConfig> = {}): Promise<RunningServer> {
  const cfg: ServerConfig = {
    port: options.port ?? DEFAULT_PORT,
    host: options.host ?? DEFAULT_HOST,
    movesLog: resolve(options.movesLog ?? DEFAULT_MOVES_LOG),
    testHooks: options.testHooks ?? false,
    clientDir: options.clientDir ?? CLIENT_DIR,
  };
  // E1-RF-08 / clarify D-10: con TEST_HOOKS=1 el reloj es manual y solo avanza con __clock.
  const manual: ManualClock | null = cfg.testHooks ? manualClock() : null;
  const clock: Clock = manual ?? realClock();
  const log = createMoveLog(cfg.movesLog);
  const rooms = new Map<string, Room>();
  const conns = new Set<Conn>();

  const send = (conn: Conn, msg: object): void => {
    if (conn.ws.readyState === WebSocket.OPEN) conn.ws.send(JSON.stringify(msg));
  };
  // E1-RF-04: el error va solo al emisor y no toca el estado.
  const sendError = (conn: Conn, err: ErrorMessage): void => send(conn, err);

  // E1-RF-07: estado completo con seq a todos los clientes de la sala.
  const broadcastState = (room: Room): void => {
    const g = room.game;
    const text = JSON.stringify({
      type: "state",
      room: room.code,
      seq: g.seq,
      status: g.status,
      board: g.board,
      turn: g.turn,
      winner: g.winner,
      win_cells: g.win_cells,
      players: publicPlayers(room),
      spectators: spectatorCount(room),
    });
    for (const c of conns) {
      if (c.room === room.code && c.ws.readyState === WebSocket.OPEN) c.ws.send(text);
    }
  };

  // session solo al cliente afectado, justo antes de su primer state.
  const sendSession = (conn: Conn, m: Member): void => {
    send(conn, { type: "session", room: m.room, token: m.token, role: m.role, nick: m.nick });
  };

  const bind = (conn: Conn, m: Member): void => {
    conn.room = m.room;
    conn.token = m.token;
  };

  /** Desvincula la conexión: jugador → connected:false con plazo (E1-RF-08); espectador → sale. */
  const detach = (conn: Conn): void => {
    const code = conn.room;
    const token = conn.token;
    conn.room = null;
    conn.token = null;
    if (code === null || token === null) return;
    const room = rooms.get(code);
    if (room !== undefined && leave(room, token, clock) !== null) broadcastState(room);
  };

  // E1-RF-08: plazos vencidos → forfeit (línea final del registro y difusión).
  const runTick = (): void => {
    for (const ev of tick(rooms, clock)) {
      if (ev.type === "forfeit") {
        log.final(ev.room.code, ev.room.game);
        broadcastState(ev.room);
      }
    }
  };

  const roleIn = (conn: Conn, room: Room): Role | null => {
    if (conn.room !== room.code || conn.token === null) return null;
    return findMember(room, conn.token)?.role ?? null;
  };

  const handle = (conn: Conn, msg: ClientMessage): void => {
    switch (msg.type) {
      case "create": {
        // E1-RF-01/02: el creador es R y mueve primero.
        const r = createRoom(rooms, msg.nick);
        if (!r.ok) return sendError(conn, r.error);
        detach(conn);
        bind(conn, r.member);
        sendSession(conn, r.member);
        broadcastState(r.room);
        return;
      }
      case "join": {
        // E1-RF-02: segundo = A; del tercero en adelante spectator (máx. 8, luego room_full).
        if (conn.room !== null && conn.room === msg.room.toUpperCase()) {
          return sendError(conn, errorMessage("invalid_message"));
        }
        const r = joinRoom(rooms, msg.room, msg.nick);
        if (!r.ok) return sendError(conn, r.error);
        detach(conn);
        bind(conn, r.member);
        sendSession(conn, r.member);
        broadcastState(r.room);
        return;
      }
      case "move": {
        // E1-RF-04: orden contractual en validateMove (sala, espectador, game_over, turno, rango, llena).
        const room = rooms.get(msg.room.toUpperCase());
        const check = validateMove({
          game: room?.game,
          role: room === undefined ? null : roleIn(conn, room),
          col: msg.col,
        });
        if (!check.ok) return sendError(conn, check.error);
        if (room === undefined) return sendError(conn, errorMessage("invalid_message"));
        const r = applyMove(room.game, check.color, check.col);
        if (!r.ok) return sendError(conn, errorMessage(r.error));
        room.game = r.game;
        // E1-RF-11: línea por jugada (y final si terminó) antes de difundir.
        log.move(room.code, check.color, check.col, room.game);
        broadcastState(room);
        return;
      }
      case "resume": {
        // E1-RF-08: re-enlaza dentro del plazo y reenvía session + state.
        const r = resume(rooms, msg.room, msg.token, clock);
        if (!r.ok) return sendError(conn, r.error);
        // Una conexión anterior con el mismo token (recarga antes de detectar el cierre) queda sustituida.
        for (const other of conns) {
          if (other !== conn && other.token === r.member.token) {
            other.room = null;
            other.token = null;
            other.ws.close(4000, "session_replaced");
          }
        }
        if (conn.token !== r.member.token) detach(conn);
        bind(conn, r.member);
        sendSession(conn, r.member);
        broadcastState(r.room);
        return;
      }
      case "rematch": {
        // E1-RF-09: cuando ambos aceptan, session nuevo a cada jugador y después state.
        const room = rooms.get(msg.room.toUpperCase());
        if (room === undefined || conn.room !== room.code || conn.token === null) {
          return sendError(conn, errorMessage("invalid_message"));
        }
        const r = requestRematch(room, conn.token);
        if (!r.ok) return sendError(conn, r.error);
        if (!r.started) return;
        for (const m of r.members) {
          for (const c of conns) {
            if (c.room === room.code && c.token === m.token) sendSession(c, m);
          }
        }
        broadcastState(room);
        return;
      }
      case "__clock": {
        // Solo con TEST_HOOKS=1 (parseMessage ya lo rechaza sin hooks).
        if (manual === null) return sendError(conn, errorMessage("invalid_message"));
        manual.advance(msg.advance_ms);
        runTick();
        return;
      }
      default: {
        const unreachable: never = msg;
        void unreachable;
      }
    }
  };

  const server = createServer(createHttpHandler(cfg.clientDir));
  const wss = new WebSocketServer({ server, path: "/ws", maxPayload: MAX_PAYLOAD });
  wss.on("error", () => {
    // Los errores de escucha se notifican por `server` (rechazo de startServer).
  });
  wss.on("connection", (ws: WebSocket) => {
    const conn: Conn = { ws, limiter: createLimiter(), room: null, token: null };
    conns.add(conn);
    ws.on("message", (data: RawData) => {
      // E1-RNF-02: límite antes de parsear; el exceso no se procesa y el socket sigue abierto.
      if (!conn.limiter.allow()) return sendError(conn, errorMessage("rate_limited"));
      const parsed = parseMessage(data, { testHooks: cfg.testHooks });
      if (!parsed.ok) return sendError(conn, parsed.error);
      try {
        runTick();
        handle(conn, parsed.msg);
      } catch (err: unknown) {
        console.error("error procesando mensaje:", err);
        sendError(conn, errorMessage("invalid_message"));
      }
    });
    ws.on("close", () => {
      // E1-RF-08: jugador → connected:false y difusión.
      conns.delete(conn);
      detach(conn);
    });
    ws.on("error", () => {
      // El cierre posterior desvincula la conexión.
    });
  });

  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(cfg.port, cfg.host, () => {
      server.off("error", fail);
      ok();
    });
  });
  const timer: ReturnType<typeof setInterval> | null = manual === null ? setInterval(runTick, TICK_INTERVAL_MS) : null;
  timer?.unref();
  const port = (server.address() as AddressInfo).port;

  return {
    server,
    host: cfg.host,
    port,
    async close(): Promise<void> {
      if (timer !== null) clearInterval(timer);
      for (const c of conns) c.ws.terminate();
      await new Promise<void>((done) => wss.close(() => done()));
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

// npm start: node server/main.ts
if (isMainModule()) {
  const cfg = configFromEnv();
  startServer(cfg).then(
    (s) => {
      console.log(`Cuatro en línea escuchando en ${s.host}:${s.port} (ws en /ws)`);
      const stop = (): void => {
        void s.close().then(() => process.exit(0));
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    },
    (err: unknown) => {
      console.error(err);
      process.exitCode = 1;
    },
  );
}
