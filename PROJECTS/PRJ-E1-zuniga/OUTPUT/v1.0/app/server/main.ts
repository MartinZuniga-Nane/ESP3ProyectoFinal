// Punto de entrada: compone HTTP, WebSocket /ws, protocolo, salas, sesiones, limitador y registro.
// E1-RF-07: el servidor es la única autoridad; cada cambio de estado se difunde completo a la sala.
// Sin child_process, eval ni new Function (E1-TC-16).
import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { RawData } from 'ws';
import { handleHttp } from './http.ts';
import { DEFAULT_MOVES_LOG, appendFinal, appendMove } from './movelog.ts';
import { errorMessage, isParseError, parseMessage, validateNick } from './protocol.ts';
import type { ClientMessage, ErrorCode } from './protocol.ts';
import { RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS, createLimiter } from './ratelimit.ts';
import type { Limiter } from './ratelimit.ts';
import { createRoom, joinRoom, playMove, requestRematch, stateMessage } from './rooms.ts';
import type { Room, Session } from './rooms.ts';
import {
  RECONNECT_MS,
  createTestClock,
  expire,
  markDisconnected,
  resume,
  systemClock,
} from './sessions.ts';
import type { Clock, TestClock } from './sessions.ts';

// D-14: valores por defecto de las únicas variables de entorno (PORT, HOST, MOVES_LOG, TEST_HOOKS).
const DEFAULT_PORT = 8080;
const DEFAULT_HOST = '127.0.0.1';
const WS_PATH = '/ws';
const MAX_PAYLOAD_BYTES = 4096;
// E1-RF-08: cada cuánto se evalúan las expiraciones con el reloj real (sin TEST_HOOKS).
const EXPIRE_INTERVAL_MS = 1000;

interface Config {
  port: number;
  host: string;
  movesLog: string;
  testHooks: boolean;
}

function readConfig(env: NodeJS.ProcessEnv): Config {
  const rawPort = env.PORT ?? String(DEFAULT_PORT);
  const port = Number(rawPort);
  if (rawPort.trim() === '' || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORT no válido: ' + rawPort);
  }
  return {
    port,
    host: env.HOST !== undefined && env.HOST !== '' ? env.HOST : DEFAULT_HOST,
    movesLog: env.MOVES_LOG !== undefined && env.MOVES_LOG !== '' ? env.MOVES_LOG : DEFAULT_MOVES_LOG,
    testHooks: env.TEST_HOOKS === '1',
  };
}

const config = readConfig(process.env);
// D-07: con TEST_HOOKS el tiempo de reconexión solo avanza con __clock; si no, reloj del sistema.
const testClock: TestClock | null = config.testHooks ? createTestClock() : null;
const clock: Clock = testClock ?? systemClock;

// Una conexión WebSocket y el miembro de sala (token) al que está asociada.
interface Conn {
  ws: WebSocket;
  limiter: Limiter;
  room: string | null;
  token: string | null;
}

const rooms = new Map<string, Room>();
const members = new Map<string, Set<Conn>>();

// --- Envío ---

function send(conn: Conn, message: object): void {
  if (conn.ws.readyState === WebSocket.OPEN) conn.ws.send(JSON.stringify(message));
}

// E1-RF-04: el error va solo al emisor y nunca cambia estado ni seq.
function sendError(conn: Conn, code: ErrorCode): void {
  send(conn, errorMessage(code));
}

// D-05: session solo a quien crea, se une o reanuda (y en la revancha, a cada jugador).
function sendSession(conn: Conn, session: Session): void {
  send(conn, {
    type: 'session',
    room: session.room,
    token: session.token,
    role: session.role,
    nick: session.nick,
  });
}

// E1-RF-07: estado completo a todos los clientes de la sala (jugadores y espectadores).
function broadcast(room: Room): void {
  const conns = members.get(room.code);
  if (conns === undefined) return;
  const text = JSON.stringify(stateMessage(room));
  for (const conn of conns) {
    if (conn.ws.readyState === WebSocket.OPEN) conn.ws.send(text);
  }
}

// E1-RF-11: un fallo de disco se registra pero no tumba el servidor.
function safeLog(write: () => unknown): void {
  try {
    write();
  } catch (err) {
    console.error('No se pudo escribir en MOVES_LOG:', err);
  }
}

// --- Pertenencia a salas ---

function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

function bind(conn: Conn, code: string, token: string): void {
  let set = members.get(code);
  if (set === undefined) {
    set = new Set<Conn>();
    members.set(code, set);
  }
  set.add(conn);
  conn.room = code;
  conn.token = token;
}

function unbind(conn: Conn): void {
  if (conn.room !== null) members.get(conn.room)?.delete(conn);
  conn.room = null;
  conn.token = null;
}

function connsWithToken(room: Room, token: string): Conn[] {
  const set = members.get(room.code);
  return set === undefined ? [] : [...set].filter((c) => c.token === token);
}

// La sala del mensaje solo vale si existe y la conexión es miembro de ella (si no, invalid_message).
function memberRoom(conn: Conn, code: string): { room: Room; token: string } | null {
  const room = rooms.get(normalizeCode(code));
  if (room === undefined || conn.room !== room.code || conn.token === null) return null;
  return { room, token: conn.token };
}

// Se elimina una sala sin conexiones cuando ningún jugador puede ya reanudar (E1-RF-08).
function disposeIfIdle(room: Room): void {
  const conns = members.get(room.code);
  if (conns !== undefined && conns.size > 0) return;
  const now = clock.now();
  const pending = room.players.some(
    (p) => p.connected || p.disconnectedAt === null || now - p.disconnectedAt <= RECONNECT_MS,
  );
  if (pending) return;
  rooms.delete(room.code);
  members.delete(room.code);
}

// E1-RF-08: el socket deja la sala; un jugador queda connected:false y se difunde el estado.
function detach(conn: Conn): void {
  const code = conn.room;
  const token = conn.token;
  unbind(conn);
  if (code === null || token === null) return;
  const room = rooms.get(code);
  if (room === undefined) return;
  const result = markDisconnected(room, token, clock);
  if (result.kind !== 'unknown') broadcast(room);
  disposeIfIdle(room);
}

// D-05: session inmediatamente antes del primer state que recibe quien entra.
function admit(conn: Conn, room: Room, session: Session): void {
  bind(conn, room.code, session.token);
  sendSession(conn, session);
  broadcast(room);
}

// E1-RF-08: abandono de quien superó el plazo; línea final del registro y difusión.
function sweep(): void {
  for (const room of expire(rooms.values(), clock)) {
    safeLog(() => appendFinal(config.movesLog, room.code, room.state));
    broadcast(room);
  }
  for (const room of [...rooms.values()]) disposeIfIdle(room);
}

// --- Manejadores por tipo de mensaje ---

// E1-RF-01 / E1-RF-02 / E1-RF-12: el creador es R; el apodo se valida antes.
function onCreate(conn: Conn, rawNick: string): void {
  const nick = validateNick(rawNick);
  if (!nick.ok) return sendError(conn, nick.code);
  detach(conn);
  const created = createRoom(rooms, nick.nick);
  rooms.set(created.room.code, created.room);
  members.set(created.room.code, new Set<Conn>());
  admit(conn, created.room, created.session);
}

// E1-RF-02: 2.º = A, del 3.º en adelante espectador; el 9.º espectador recibe room_full.
function onJoin(conn: Conn, code: string, rawNick: string): void {
  const nick = validateNick(rawNick);
  if (!nick.ok) return sendError(conn, nick.code);
  const room = rooms.get(normalizeCode(code));
  if (room === undefined || conn.room === room.code) return sendError(conn, 'invalid_message');
  const res = joinRoom(room, nick.nick);
  if (!res.ok) return sendError(conn, res.code);
  detach(conn);
  admit(conn, room, res.session);
}

// E1-RF-04 / D-04: malformado y sala desconocida → invalid_message; el resto lo ordena playMove.
function onMove(conn: Conn, code: string, col: number): void {
  const member = memberRoom(conn, code);
  if (member === null) return sendError(conn, 'invalid_message');
  const { room, token } = member;
  const res = playMove(room, token, col);
  if (!res.ok) return sendError(conn, res.code);
  // E1-RF-11: una línea por jugada válida y otra final si la partida terminó (win | draw).
  safeLog(() => appendMove(config.movesLog, room.code, res.state, res.color, res.col));
  if (res.finished) safeLog(() => appendFinal(config.movesLog, room.code, res.state));
  broadcast(room);
}

// E1-RF-08: re-asocia al jugador y le reenvía session + state; el resto ve connected:true.
function onResume(conn: Conn, code: string, token: string): void {
  const room = rooms.get(normalizeCode(code));
  if (room === undefined) return sendError(conn, 'invalid_message');
  const res = resume(room, token, clock);
  if (!res.ok) return sendError(conn, res.code);
  // Un socket antiguo con el mismo token deja de representar al jugador.
  for (const other of connsWithToken(room, token)) {
    if (other !== conn) unbind(other);
  }
  if (conn.room !== room.code || conn.token !== token) detach(conn);
  admit(conn, room, res.session);
}

// E1-RF-09: al aceptar ambos, session nuevo a cada jugador con su rol y luego state.
function onRematch(conn: Conn, code: string): void {
  const member = memberRoom(conn, code);
  if (member === null) return sendError(conn, 'invalid_message');
  const { room, token } = member;
  const res = requestRematch(room, token);
  if (!res.ok) return sendError(conn, res.code);
  if (!res.started) return;
  for (const session of res.sessions) {
    for (const target of connsWithToken(room, session.token)) sendSession(target, session);
  }
  broadcast(room);
}

// D-07: solo con TEST_HOOKS=1 (protocol.ts lo rechaza sin hooks); avanza y evalúa al instante.
function onClock(conn: Conn, advanceMs: number): void {
  if (testClock === null) return sendError(conn, 'invalid_message');
  testClock.advance(advanceMs);
  sweep();
}

function dispatch(conn: Conn, msg: ClientMessage): void {
  switch (msg.type) {
    case 'create':
      return onCreate(conn, msg.nick);
    case 'join':
      return onJoin(conn, msg.room, msg.nick);
    case 'move':
      return onMove(conn, msg.room, msg.col);
    case 'resume':
      return onResume(conn, msg.room, msg.token);
    case 'rematch':
      return onRematch(conn, msg.room);
    case '__clock':
      return onClock(conn, msg.advance_ms);
  }
}

function rawToText(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  return Buffer.from(data).toString('utf8');
}

// E1-RNF-02: primero el limitador (rate_limited, sin procesar ni cerrar), luego parseo y reglas.
function onMessage(conn: Conn, data: RawData, isBinary: boolean): void {
  try {
    if (!conn.limiter.allow()) return sendError(conn, 'rate_limited');
    if (isBinary) return sendError(conn, 'invalid_message');
    const parsed = parseMessage(rawToText(data), { testHooks: config.testHooks });
    if (isParseError(parsed)) return sendError(conn, parsed.error);
    dispatch(conn, parsed);
  } catch (err) {
    console.error('Error procesando un mensaje:', err);
  }
}

// --- Transporte ---

// Solo se aceptan WebSocket del mismo origen (o clientes sin cabecera Origin).
function originAllowed(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function rejectUpgrade(socket: Duplex, status: string): void {
  socket.write('HTTP/1.1 ' + status + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  socket.destroy();
}

const server = createServer(handleHttp);
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });

server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
  const pathname = (req.url ?? '').split('?')[0];
  if (pathname !== WS_PATH) return rejectUpgrade(socket, '404 Not Found');
  if (!originAllowed(req)) return rejectUpgrade(socket, '403 Forbidden');
  wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
    wss.emit('connection', ws, req);
  });
});

wss.on('connection', (ws: WebSocket) => {
  // E1-RNF-02: limitador propio por conexión (10 mensajes / 1000 ms, tiempo real).
  const conn: Conn = {
    ws,
    limiter: createLimiter(RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS),
    room: null,
    token: null,
  };
  ws.on('message', (data: RawData, isBinary: boolean) => onMessage(conn, data, isBinary));
  ws.on('close', () => detach(conn));
  ws.on('error', (err: Error) => console.error('Error WebSocket:', err.message));
});

// E1-RF-08: sin TEST_HOOKS, un intervalo real evalúa las expiraciones contra systemClock.
if (testClock === null) setInterval(sweep, EXPIRE_INTERVAL_MS).unref();

server.listen(config.port, config.host, () => {
  console.log('Cuatro en Línea escuchando en http://' + config.host + ':' + config.port);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    wss.close();
    server.close();
    process.exit(0);
  });
}
