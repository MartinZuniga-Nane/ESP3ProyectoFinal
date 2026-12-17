import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { resolve } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import type { RawData } from 'ws';
import { dropPiece } from './engine.ts';
import { DEFAULT_CLIENT_DIR, createHttpHandler } from './http.ts';
import { MoveLog, resolveLogPath } from './movelog.ts';
import { ERROR_MESSAGES, checkMove, parseMessage } from './protocol.ts';
import type { ClientMessage, ErrorCode } from './protocol.ts';
import { RateLimiter } from './ratelimit.ts';
import { RoomRegistry, playersView, spectatorCount } from './rooms.ts';
import type { Member, Room } from './rooms.ts';
import { ManualClock, SessionStore, SystemClock, forfeitState } from './sessions.ts';
import type { Clock } from './sessions.ts';

export interface ServerOptions {
  port: number;
  host: string;
  movesLog: string;
  testHooks: boolean;
  clientDir?: string;
}

export interface RunningServer {
  server: Server;
  port: number;
  close(): Promise<void>;
}

interface Conn {
  ws: WebSocket;
  limiter: RateLimiter;
  room: string | null;
  memberId: number | null;
}

type Msg<T extends ClientMessage['type']> = Extract<ClientMessage, { type: T }>;

// E1-RNF-02: small payload cap; every valid message is tiny.
const MAX_PAYLOAD = 4096;
const EXPIRY_CHECK_MS = 1000;

function rawToString(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return data.toString('utf8');
}

// Composition root: wires HTTP, WebSocket, rooms, sessions, rate limit and move log.
export async function startServer(opts: ServerOptions): Promise<RunningServer> {
  // E1-RF-08: injected clock; ManualClock only exists with TEST_HOOKS.
  const manual = opts.testHooks ? new ManualClock(0) : null;
  const clock: Clock = manual ?? new SystemClock();
  const registry = new RoomRegistry();
  const sessions = new SessionStore(clock);
  const log = new MoveLog(opts.movesLog);
  const sockets = new Map<string, Map<number, Conn>>();

  function sendRaw(ws: WebSocket, text: string): void {
    if (ws.readyState === WebSocket.OPEN) ws.send(text);
  }

  function sendError(conn: Conn, code: ErrorCode): void {
    sendRaw(conn.ws, JSON.stringify({ type: 'error', code, message: ERROR_MESSAGES[code] }));
  }

  function sendSession(conn: Conn, room: string, token: string, member: Member): void {
    sendRaw(conn.ws, JSON.stringify({ type: 'session', room, token, role: member.role, nick: member.nick }));
  }

  // E1-RF-07: the state message is serialized once and sent identically to the whole room.
  function broadcast(room: Room): void {
    const s = room.state;
    const text = JSON.stringify({
      type: 'state',
      room: room.code,
      seq: s.seq,
      status: s.status,
      board: s.board,
      turn: s.turn,
      winner: s.winner,
      win_cells: s.win_cells,
      players: playersView(room),
      spectators: spectatorCount(room),
    });
    const map = sockets.get(room.code);
    if (!map) return;
    for (const conn of map.values()) sendRaw(conn.ws, text);
  }

  function bind(conn: Conn, code: string, member: Member): void {
    conn.room = code;
    conn.memberId = member.id;
    let map = sockets.get(code);
    if (!map) {
      map = new Map();
      sockets.set(code, map);
    }
    map.set(member.id, conn);
  }

  // Drop a room once nobody is connected and nobody can still resume.
  function maybeRemove(room: Room): void {
    const map = sockets.get(room.code);
    if (map && map.size > 0) return;
    if (room.members.some((m) => sessions.isPending(room.code, m.id))) return;
    registry.remove(room.code);
    sessions.clearRoom(room.code);
    sockets.delete(room.code);
  }

  // E1-RF-08: abandonment. Only a game in progress with an opponent present is forfeited.
  function applyForfeit(room: Room, member: Member): void {
    const role = member.role;
    if (role === 'spectator') return;
    if (room.state.status !== 'playing') return;
    if (!room.members.some((m) => m.role !== 'spectator' && m.id !== member.id)) return;
    room.state = forfeitState(room.state, role);
    log.appendFinal(room.code, room.state);
    broadcast(room);
  }

  function evaluateExpirations(): void {
    for (const e of sessions.expireDue()) {
      const room = registry.get(e.room);
      if (!room) continue;
      const member = room.members.find((m) => m.id === e.memberId);
      if (member && !member.connected) applyForfeit(room, member);
      maybeRemove(room);
    }
  }

  function handleCreate(conn: Conn, msg: Msg<'create'>): void {
    if (conn.room !== null) return sendError(conn, 'invalid_message');
    const { room, member } = registry.create(msg.nick);
    const token = sessions.issue(room.code, member.id);
    bind(conn, room.code, member);
    sendSession(conn, room.code, token, member);
    broadcast(room);
  }

  function handleJoin(conn: Conn, msg: Msg<'join'>): void {
    if (conn.room !== null) return sendError(conn, 'invalid_message');
    const res = registry.join(msg.room, msg.nick);
    if (!res.ok) return sendError(conn, res.code);
    const token = sessions.issue(res.room.code, res.member.id);
    bind(conn, res.room.code, res.member);
    sendSession(conn, res.room.code, token, res.member);
    broadcast(res.room);
  }

  // E1-RF-04: validation order lives in checkMove; errors never touch state or seq.
  function handleMove(conn: Conn, msg: Msg<'move'>): void {
    const room = registry.get(msg.room);
    if (!room) return sendError(conn, 'invalid_message');
    const role = conn.room === msg.room && conn.memberId !== null ? registry.roleOf(msg.room, conn.memberId) : null;
    const err = checkMove({ state: room.state, role, col: msg.col });
    if (err !== null) return sendError(conn, err);
    const res = dropPiece(room.state, msg.col);
    if (!res.ok) return sendError(conn, res.code);
    // E1-RF-11: log first (synchronous); the state only changes if the log write succeeded.
    log.recordMove(room.code, res.color, msg.col, res.state);
    room.state = res.state;
    broadcast(room);
  }

  function handleResume(conn: Conn, msg: Msg<'resume'>): void {
    if (conn.room !== null) return sendError(conn, 'invalid_message');
    const room = registry.get(msg.room);
    if (!room) return sendError(conn, 'invalid_message');
    const r = sessions.resume(msg.room, msg.token);
    if (!r.ok && r.reason === 'unknown') return sendError(conn, 'invalid_message');
    const memberId = r.memberId;
    const member = room.members.find((m) => m.id === memberId);
    if (!member) return sendError(conn, 'invalid_message');
    // Window elapsed: make sure the forfeit is applied; the player still gets to see the result.
    if (!r.ok) applyForfeit(room, member);

    let map = sockets.get(room.code);
    if (!map) {
      map = new Map();
      sockets.set(room.code, map);
    }
    const old = map.get(memberId);
    if (old && old !== conn) {
      old.room = null;
      old.memberId = null;
      map.delete(memberId);
      old.ws.close();
    }
    registry.reconnect(room.code, memberId);
    bind(conn, room.code, member);
    sendSession(conn, room.code, msg.token, member);
    broadcast(room);
  }

  // E1-RF-09: when both players accepted, colors swap and every connected player gets a new session.
  function handleRematch(conn: Conn, msg: Msg<'rematch'>): void {
    if (conn.room !== msg.room || conn.memberId === null) return sendError(conn, 'invalid_message');
    const res = registry.requestRematch(msg.room, conn.memberId);
    if (!res.ok) return sendError(conn, res.code);
    if (!res.started) return;
    const map = sockets.get(msg.room);
    for (const p of res.players) {
      const target = map?.get(p.id);
      if (!target) continue;
      const token = sessions.issue(msg.room, p.id);
      sendSession(target, msg.room, token, p);
    }
    broadcast(res.room);
  }

  // E1-RF-08 (test only): advance the injected clock and evaluate expirations.
  function handleClock(conn: Conn, msg: Msg<'__clock'>): void {
    if (manual === null) return sendError(conn, 'invalid_message');
    manual.advance(msg.advance_ms);
    evaluateExpirations();
  }

  function onMessage(conn: Conn, raw: string): void {
    // E1-RNF-02: rate limit first; the excess is not processed and the connection stays open.
    if (!conn.limiter.allow()) return sendError(conn, 'rate_limited');
    const parsed = parseMessage(raw, opts.testHooks);
    if (!parsed.ok) return sendError(conn, parsed.code);
    const msg = parsed.msg;
    switch (msg.type) {
      case 'create':
        return handleCreate(conn, msg);
      case 'join':
        return handleJoin(conn, msg);
      case 'move':
        return handleMove(conn, msg);
      case 'resume':
        return handleResume(conn, msg);
      case 'rematch':
        return handleRematch(conn, msg);
      case '__clock':
        return handleClock(conn, msg);
    }
  }

  // E1-RF-08: a closed socket marks the player disconnected; spectators simply leave.
  function onClose(conn: Conn): void {
    const code = conn.room;
    const id = conn.memberId;
    conn.room = null;
    conn.memberId = null;
    if (code === null || id === null) return;
    const map = sockets.get(code);
    if (!map || map.get(id) !== conn) return;
    map.delete(id);
    const role = registry.roleOf(code, id);
    const room = registry.leave(code, id);
    if (!room) return;
    if (role !== null && role !== 'spectator') sessions.markDisconnected(code, id);
    broadcast(room);
    maybeRemove(room);
  }

  const server = createServer(createHttpHandler(opts.clientDir ?? DEFAULT_CLIENT_DIR));
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });

  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      pathname = '';
    }
    if (pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws: WebSocket) => {
    const conn: Conn = { ws, limiter: new RateLimiter(), room: null, memberId: null };
    ws.on('error', () => {});
    ws.on('message', (data: RawData, isBinary: boolean) => {
      try {
        onMessage(conn, isBinary ? '' : rawToString(data));
      } catch {
        sendError(conn, 'invalid_message');
      }
    });
    ws.on('close', () => {
      try {
        onClose(conn);
      } catch {
        // Never let a bookkeeping failure take the process down.
      }
    });
  });

  const timer = setInterval(evaluateExpirations, EXPIRY_CHECK_MS);
  timer.unref();

  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, () => {
      server.off('error', reject);
      resolveListen();
    });
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr !== null ? addr.port : opts.port;

  return {
    server,
    port,
    async close(): Promise<void> {
      clearInterval(timer);
      for (const client of wss.clients) client.terminate();
      wss.close();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

function parsePort(value: string | undefined): number {
  if (value === undefined || value === '') return 8080;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 65535 ? n : 8080;
}

// Entry point (`npm start`): configuration only from PORT, HOST, MOVES_LOG and TEST_HOOKS.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) {
  const host = process.env.HOST !== undefined && process.env.HOST !== '' ? process.env.HOST : '127.0.0.1';
  startServer({
    port: parsePort(process.env.PORT),
    host,
    movesLog: resolveLogPath(process.env),
    testHooks: process.env.TEST_HOOKS === '1',
  })
    .then((running) => {
      console.log('listening on http://' + host + ':' + running.port);
    })
    .catch((err: unknown) => {
      console.error(err);
      process.exit(1);
    });
}
