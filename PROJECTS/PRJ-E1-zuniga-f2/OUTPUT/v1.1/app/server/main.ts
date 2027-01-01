// Composición del servidor: HTTP + WebSocket /ws (E1-RF-03, E1-RF-07, E1-RF-08).
// Config por entorno: PORT (8080), HOST (127.0.0.1), MOVES_LOG, TEST_HOOKS=1.
import { WebSocketServer } from 'ws';
import type { RawData, WebSocket } from 'ws';
import { createHttpServer } from './http.ts';
import { FileMoveLog } from './movelog.ts';
import { errorMessage, parseMessage } from './protocol.ts';
import { RateLimiter } from './ratelimit.ts';
import { Rooms } from './rooms.ts';
import type { Client } from './rooms.ts';
import { OffsetClock, Sessions } from './sessions.ts';

const PORT = Number(process.env['PORT'] ?? 8080) || 8080;
const HOST = process.env['HOST'] || '127.0.0.1';
const TEST_HOOKS = process.env['TEST_HOOKS'] === '1';

const clock = new OffsetClock();
const rooms = new Rooms(new FileMoveLog(process.env['MOVES_LOG']));
const sessions = new Sessions(rooms, clock, { testHooks: TEST_HOOKS });

const server = createHttpServer();
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

wss.on('connection', (ws: WebSocket) => {
  // Cliente por conexión; los errores van solo a este remitente.
  const client: Client = {
    send(msg: unknown): void {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    },
  };
  // Límite de ritmo con tiempo real (E1-RNF-02).
  const limiter = new RateLimiter();

  ws.on('message', (data: RawData, isBinary: boolean) => {
    if (!limiter.allow()) {
      client.send(errorMessage('rate_limited'));
      return;
    }
    if (isBinary) {
      client.send(errorMessage('invalid_message'));
      return;
    }
    try {
      const parsed = parseMessage(data.toString(), { testHooks: TEST_HOOKS });
      if (!parsed.ok) {
        client.send(errorMessage(parsed.code));
        return;
      }
      const m = parsed.msg;
      switch (m.type) {
        case 'create':
          rooms.create(client, m.nick);
          break;
        case 'join':
          rooms.join(client, m.room, m.nick);
          break;
        case 'move':
          rooms.move(client, m.room, m.col);
          break;
        case 'resume':
          sessions.resume(client, m.room, m.token);
          break;
        case 'rematch':
          rooms.rematch(client, m.room);
          break;
        case '__clock':
          sessions.clockMessage(client, m.advance_ms);
          break;
      }
    } catch {
      client.send(errorMessage('invalid_message'));
    }
  });

  ws.on('close', () => {
    sessions.handleClose(client);
  });
  ws.on('error', () => {
    // El evento close posterior limpia la sesión.
  });
});

// Evalúa expiraciones del plazo de reconexión con el reloj inyectado.
setInterval(() => sessions.evaluate(), 1000).unref();

server.listen(PORT, HOST, () => {
  console.log('Cuatro en Línea escuchando en http://' + HOST + ':' + PORT);
});
