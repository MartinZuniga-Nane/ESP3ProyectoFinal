// Composicion del servidor HTTP + WebSocket (E1-RF-07, E1-RF-11).
// Entorno: PORT (8080), HOST (127.0.0.1), MOVES_LOG (./moves.jsonl), TEST_HOOKS=1.
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { WebSocketServer } from 'ws';
import type { RawData, WebSocket } from 'ws';
import { applyMove } from './engine.ts';
import { createHttpHandler } from './http.ts';
import { DEFAULT_MOVES_LOG, MoveLog } from './movelog.ts';
import { errorPayload, parseMessage, validateMove } from './protocol.ts';
import type { ClientMessage, ErrorCode } from './protocol.ts';
import { RateLimiter } from './ratelimit.ts';
import { RoomManager, findMember, sessionMessage, stateMessage } from './rooms.ts';
import type { Member, Room } from './rooms.ts';
import { InjectedClock, SessionManager } from './sessions.ts';

const envPort = process.env.PORT;
const portNum = Number(envPort);
const PORT = envPort !== undefined && envPort !== '' && Number.isInteger(portNum) && portNum >= 0 && portNum <= 65535 ? portNum : 8080;
const HOST = process.env.HOST || '127.0.0.1';
const MOVES_LOG = process.env.MOVES_LOG || DEFAULT_MOVES_LOG;
const TEST_HOOKS = process.env.TEST_HOOKS === '1';
// Salas sin nadie conectado durante este tiempo (reloj inyectado) se descartan.
const ROOM_TTL_MS = 600_000;

const clientDir = resolve(import.meta.dirname, '..', 'client');
const clock = new InjectedClock();
const rooms = new RoomManager();
const sessions = new SessionManager(rooms, clock);
const log = new MoveLog(MOVES_LOG);

interface Binding {
  room: string;
  token: string;
}
const bindings = new WeakMap<WebSocket, Binding>();
// token -> socket vivo de ese miembro.
const conns = new Map<string, WebSocket>();

function send(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
}

// Los errores van solo al emisor y nunca tocan el estado ni seq.
function sendError(ws: WebSocket, code: ErrorCode): void {
  send(ws, errorPayload(code));
}

// E1-RF-07: state completo a todos los clientes de la sala.
function broadcast(room: Room): void {
  const text = JSON.stringify(stateMessage(room));
  for (const m of room.members) {
    const ws = conns.get(m.token);
    if (ws && ws.readyState === ws.OPEN) ws.send(text);
  }
}

function attach(ws: WebSocket, room: Room, member: Member): void {
  bindings.set(ws, { room: room.code, token: member.token });
  conns.set(member.token, ws);
}

// Evalua expiraciones del reloj inyectado: forfeit (registro final + difusion) y limpieza.
function tick(): void {
  for (const room of sessions.expire()) {
    log.end(room.code, room.state);
    broadcast(room);
  }
  const now = clock.now();
  for (const room of [...rooms.rooms.values()]) {
    const idle = room.members.every((m) => !m.connected && m.disconnectedAt !== null && now - m.disconnectedAt > ROOM_TTL_MS);
    if (idle) rooms.remove(room.code);
  }
}

function handle(ws: WebSocket, msg: ClientMessage): void {
  switch (msg.type) {
    case 'create': {
      if (bindings.has(ws)) return sendError(ws, 'invalid_message');
      const { room, member } = rooms.create(msg.nick);
      attach(ws, room, member);
      send(ws, sessionMessage(room, member));
      broadcast(room);
      return;
    }
    case 'join': {
      if (bindings.has(ws)) return sendError(ws, 'invalid_message');
      const r = rooms.join(msg.room, msg.nick);
      if (!r.ok) return sendError(ws, r.code);
      attach(ws, r.room, r.member);
      send(ws, sessionMessage(r.room, r.member));
      broadcast(r.room);
      return;
    }
    case 'move': {
      const b = bindings.get(ws);
      const room = rooms.get(msg.room);
      const member = room && b && b.room === msg.room ? findMember(room, b.token) : undefined;
      // E1-RF-04: orden de comprobaciones del contrato.
      const err = validateMove(room?.state, member?.role, msg.col);
      if (err !== null) return sendError(ws, err);
      if (!room || !member || member.role === 'spectator') return sendError(ws, 'invalid_message');
      const res = applyMove(room.state, member.role, msg.col);
      if (!res.ok) return sendError(ws, res.code);
      room.state = res.state;
      log.move(room.code, member.role, msg.col, res.state);
      if (res.state.status !== 'playing') log.end(room.code, res.state);
      broadcast(room);
      return;
    }
    case 'resume': {
      if (bindings.has(ws)) return sendError(ws, 'invalid_message');
      const before = rooms.get(msg.room)?.state.status;
      const r = sessions.resume(msg.room, msg.token);
      if (!r.ok) return sendError(ws, r.code);
      // Un resume tardio puede haber aplicado el forfeit: se registra el final.
      if (before === 'playing' && r.room.state.status === 'forfeit') log.end(r.room.code, r.room.state);
      const old = conns.get(msg.token);
      if (old && old !== ws) {
        bindings.delete(old);
        old.close();
      }
      attach(ws, r.room, r.member);
      send(ws, sessionMessage(r.room, r.member));
      broadcast(r.room);
      return;
    }
    case 'rematch': {
      const b = bindings.get(ws);
      if (!b || b.room !== msg.room) return sendError(ws, 'invalid_message');
      const r = rooms.requestRematch(msg.room, b.token);
      if (!r.ok) return sendError(ws, r.code);
      if (!r.started) return;
      const room = rooms.get(msg.room);
      if (!room) return;
      // E1-RF-09: session nuevo con el rol intercambiado, despues state.
      for (const m of room.members) {
        if (m.role === 'spectator') continue;
        const target = conns.get(m.token);
        if (target) send(target, sessionMessage(room, m));
      }
      broadcast(room);
      return;
    }
    case '__clock': {
      // Solo llega aqui con TEST_HOOKS=1 (protocol.ts lo rechaza si no).
      clock.advance(msg.advance_ms);
      tick();
      return;
    }
  }
}

function toText(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

const server = createServer(createHttpHandler(clientDir));
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

wss.on('connection', (ws: WebSocket) => {
  // E1-RNF-02: limitador propio por conexion (tiempo real).
  const limiter = new RateLimiter();
  ws.on('error', () => {});
  ws.on('message', (data: RawData, isBinary: boolean) => {
    try {
      if (!limiter.allow()) return sendError(ws, 'rate_limited');
      if (isBinary) return sendError(ws, 'invalid_message');
      const parsed = parseMessage(toText(data), TEST_HOOKS);
      if (!parsed.ok) return sendError(ws, parsed.code);
      handle(ws, parsed.msg);
    } catch (e) {
      console.error(e);
    }
  });
  // E1-RF-08: al cerrar, el jugador queda connected:false y se difunde state.
  ws.on('close', () => {
    const b = bindings.get(ws);
    if (!b) return;
    bindings.delete(ws);
    if (conns.get(b.token) === ws) conns.delete(b.token);
    const room = sessions.disconnect(b.room, b.token);
    if (room) broadcast(room);
  });
});

setInterval(tick, 1000).unref();

server.listen(PORT, HOST, () => {
  console.log('Cuatro en Linea escuchando en http://' + HOST + ':' + PORT);
});
