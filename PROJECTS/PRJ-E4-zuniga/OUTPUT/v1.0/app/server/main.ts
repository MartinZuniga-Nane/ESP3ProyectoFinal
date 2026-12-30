// Composition root: HTTP + WebSocket(/ws) + protocol + rate limit + rooms + sessions + move log.
// (Ex-E4-RF-04, RF-07, RF-08, RNF-01, RNF-02)
import { createServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { RawData } from 'ws';
import { handleHttp } from './http.ts';
import { MoveLog, resolveLogPath } from './movelog.ts';
import { errorMessage, parseClientMessage } from './protocol.ts';
import { RateLimiter } from './ratelimit.ts';
import { RoomManager } from './rooms.ts';
import type { Conn } from './rooms.ts';
import type { Clock } from './sessions.ts';

// Ex-RNF-01: injectable clock. Real time plus an offset that __clock (TEST_HOOKS=1) can advance.
class OffsetClock implements Clock {
  private offset = 0;

  now(): number {
    return Date.now() + this.offset;
  }

  advance(ms: number): void {
    this.offset += ms;
  }
}

const PORT = Number.parseInt(process.env.PORT ?? '', 10) || 8080;
const HOST = process.env.HOST !== undefined && process.env.HOST !== '' ? process.env.HOST : '127.0.0.1';
const TEST_HOOKS = process.env.TEST_HOOKS === '1';
const MAX_PAYLOAD_BYTES = 4096;
const TICK_INTERVAL_MS = 1000;

const clock = new OffsetClock();
const rooms = new RoomManager(clock, new MoveLog(resolveLogPath()));

const server = createServer((req, res) => {
  handleHttp(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });

// Only /ws upgrades; any other upgrade path is a 404.
server.on('upgrade', (req, socket, head) => {
  const pathname = (req.url ?? '').split('?')[0];
  if (pathname !== '/ws') {
    socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

function rawToText(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

wss.on('connection', (ws: WebSocket) => {
  const conn: Conn = {
    send(message: unknown): void {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
    },
  };
  // Ex-RNF-02: per-connection limiter on real time (performance.now).
  const limiter = new RateLimiter();

  ws.on('message', (data: RawData) => {
    // Excess messages are answered and not processed; the connection stays open.
    if (!limiter.allow()) return conn.send(errorMessage('rate_limited'));
    const parsed = parseClientMessage(rawToText(data));
    // Errors go only to the sender and never change state.
    if (!parsed.ok) return conn.send(errorMessage(parsed.code));
    const msg = parsed.msg;
    try {
      switch (msg.type) {
        case 'create':
          rooms.create(conn, msg.nick);
          break;
        case 'join':
          rooms.join(conn, msg.room, msg.nick);
          break;
        case 'move':
          rooms.move(conn, { room: msg.room, row: msg.row, col: msg.col });
          break;
        case 'resume':
          rooms.resume(conn, msg.room, msg.token);
          break;
        case 'rematch':
          rooms.rematch(conn, msg.room);
          break;
        case '__clock':
          // Test-only: without TEST_HOOKS=1 this message is invalid.
          if (!TEST_HOOKS) {
            conn.send(errorMessage('invalid_message'));
          } else {
            clock.advance(msg.advance_ms);
            rooms.tick();
          }
          break;
      }
    } catch {
      conn.send(errorMessage('invalid_message'));
    }
  });

  ws.on('close', () => {
    rooms.disconnect(conn);
  });
  ws.on('error', () => {
    ws.terminate();
  });
});

// Ex-RF-08: evaluate reconnection windows periodically as well.
const timer = setInterval(() => rooms.tick(), TICK_INTERVAL_MS);
timer.unref();

server.listen(PORT, HOST, () => {
  console.log('Reversi listening on http://' + HOST + ':' + PORT);
});
