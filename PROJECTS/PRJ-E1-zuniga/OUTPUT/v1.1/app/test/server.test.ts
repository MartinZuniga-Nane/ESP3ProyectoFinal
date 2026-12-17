import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { startServer } from '../server/main.ts';
import type { RunningServer } from '../server/main.ts';

type Msg = { type: string; [key: string]: unknown };

let dir = '';
let logPath = '';
let hooked: RunningServer;
let plain: RunningServer;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'server-test-'));
  const clientDir = join(dir, 'client');
  mkdirSync(clientDir);
  writeFileSync(join(clientDir, 'index.html'), '<!doctype html><title>t</title>');
  writeFileSync(join(clientDir, 'style.css'), 'body { margin: 0; }');
  writeFileSync(join(clientDir, 'app.ts'), 'export const x: number = 1;\nexport function f(a: string): string { return a; }\n');
  writeFileSync(join(dir, 'secret.txt'), 'top-secret');
  logPath = join(dir, 'moves.jsonl');
  hooked = await startServer({ port: 0, host: '127.0.0.1', movesLog: logPath, testHooks: true, clientDir });
  plain = await startServer({
    port: 0,
    host: '127.0.0.1',
    movesLog: join(dir, 'plain.jsonl'),
    testHooks: false,
    clientDir,
  });
});

after(async () => {
  await hooked.close();
  await plain.close();
  rmSync(dir, { recursive: true, force: true });
});

function rawGet(port: number, path: string, method = 'GET'): Promise<{ status: number; type: string; body: string }> {
  return new Promise((resolveReq, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () =>
        resolveReq({
          status: res.statusCode ?? 0,
          type: String(res.headers['content-type'] ?? ''),
          body: Buffer.concat(chunks).toString('utf8'),
        }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

class Client {
  readonly ws: WebSocket;
  private readonly queue: Msg[] = [];
  private readonly waiters: ((m: Msg) => void)[] = [];

  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data) => {
      const m = JSON.parse(data.toString()) as Msg;
      const waiter = this.waiters.shift();
      if (waiter) waiter(m);
      else this.queue.push(m);
    });
  }

  static open(port: number): Promise<Client> {
    return new Promise((resolveOpen, reject) => {
      const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws');
      const client = new Client(ws);
      ws.once('open', () => resolveOpen(client));
      ws.once('error', reject);
    });
  }

  send(obj: unknown): void {
    this.ws.send(JSON.stringify(obj));
  }

  next(): Promise<Msg> {
    const m = this.queue.shift();
    if (m) return Promise.resolve(m);
    return new Promise((resolveNext, reject) => {
      const t = setTimeout(() => reject(new Error('timeout waiting for message')), 3000);
      this.waiters.push((msg) => {
        clearTimeout(t);
        resolveNext(msg);
      });
    });
  }

  pending(): number {
    return this.queue.length;
  }

  close(): Promise<void> {
    return new Promise((resolveClose) => {
      if (this.ws.readyState === WebSocket.CLOSED) return resolveClose();
      this.ws.once('close', () => resolveClose());
      this.ws.close();
    });
  }
}

// Creator Ana (R) and joiner Beto (A); all initial messages consumed.
async function pair(port: number): Promise<{ a: Client; b: Client; room: string; tokenA: string }> {
  const a = await Client.open(port);
  a.send({ type: 'create', nick: 'Ana' });
  const sa = await a.next();
  await a.next();
  const room = String(sa.room);
  const b = await Client.open(port);
  b.send({ type: 'join', room, nick: 'Beto' });
  await b.next();
  await b.next();
  await a.next();
  return { a, b, room, tokenA: String(sa.token) };
}

async function play(a: Client, b: Client, room: string, cols: number[]): Promise<void> {
  for (let i = 0; i < cols.length; i++) {
    const mover = i % 2 === 0 ? a : b;
    mover.send({ type: 'move', room, col: cols[i] });
    await a.next();
    await b.next();
  }
}

function logLines(): Record<string, unknown>[] {
  return readFileSync(logPath, 'utf8')
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

test('GET /healthz is 200 ok', async () => {
  const r = await rawGet(hooked.port, '/healthz');
  assert.equal(r.status, 200);
  assert.equal(r.body, 'ok');
});

test('GET / serves index.html and /client files with the right types', async () => {
  const index = await rawGet(hooked.port, '/');
  assert.equal(index.status, 200);
  assert.match(index.type, /^text\/html/);
  assert.match(index.body, /<title>t<\/title>/);
  const css = await rawGet(hooked.port, '/client/style.css');
  assert.equal(css.status, 200);
  assert.match(css.type, /^text\/css/);
});

test('client .ts modules are served as JavaScript with types stripped', async () => {
  const r = await rawGet(hooked.port, '/client/app.ts');
  assert.equal(r.status, 200);
  assert.equal(r.type, 'text/javascript');
  assert.match(r.body, /export const x/);
  assert.ok(!r.body.includes(': number'));
  assert.ok(!r.body.includes(': string'));
});

test('any other path is 404, including /admin (E1-TC-16)', async () => {
  for (const path of ['/admin', '/admin/exec', '/server/main.ts', '/package.json', '/client/missing.js', '/client/', '/etc/passwd']) {
    const r = await rawGet(hooked.port, path);
    assert.equal(r.status, 404, path);
  }
  assert.equal((await rawGet(hooked.port, '/admin', 'POST')).status, 404);
});

test('path traversal outside client/ is rejected', async () => {
  const paths = [
    '/client/../secret.txt',
    '/client/%2e%2e/secret.txt',
    '/client/..%2fsecret.txt',
    '/client/%2e%2e%2fsecret.txt',
    '/client/..\\secret.txt',
    '/client/.hidden',
  ];
  for (const path of paths) {
    const r = await rawGet(hooked.port, path);
    assert.equal(r.status, 404, path);
    assert.ok(!r.body.includes('top-secret'), path);
  }
});

test('create then join: session only to the entering client, state to the whole room', async () => {
  const a = await Client.open(hooked.port);
  a.send({ type: 'create', nick: 'Ana' });
  const sa = await a.next();
  assert.equal(sa.type, 'session');
  assert.match(String(sa.room), /^[A-Z2-9]{6}$/);
  assert.match(String(sa.token), /^[0-9a-f]{32}$/);
  assert.equal(sa.role, 'R');
  assert.equal(sa.nick, 'Ana');
  const st0 = await a.next();
  assert.equal(st0.type, 'state');
  assert.equal(st0.seq, 0);
  assert.equal(st0.status, 'playing');
  assert.equal(st0.turn, 'R');
  assert.deepEqual(st0.players, [{ nick: 'Ana', color: 'R', connected: true }]);
  assert.equal(st0.spectators, 0);

  const b = await Client.open(hooked.port);
  b.send({ type: 'join', room: String(sa.room), nick: 'Beto' });
  const sb = await b.next();
  assert.equal(sb.type, 'session');
  assert.equal(sb.role, 'A');
  assert.equal((await b.next()).type, 'state');
  const broadcastA = await a.next();
  assert.equal(broadcastA.type, 'state');
  assert.equal((broadcastA.players as unknown[]).length, 2);
  await delay(50);
  assert.equal(a.pending(), 0);
  await a.close();
  await b.close();
});

test('a valid move reaches both clients with seq 1 and is logged', async () => {
  const { a, b, room } = await pair(hooked.port);
  a.send({ type: 'move', room, col: 3 });
  const sa = await a.next();
  const sb = await b.next();
  assert.deepEqual(sa, sb);
  assert.equal(sa.seq, 1);
  assert.equal(sa.turn, 'A');
  assert.equal((sa.board as string[])[6], '...R....');
  const line = logLines().find((l) => l.room === room);
  assert.ok(line);
  assert.equal(line.seq, 1);
  assert.equal(line.color, 'R');
  assert.equal(line.col, 3);
  assert.match(String(line.state_hash), /^[0-9a-f]{64}$/);
  await a.close();
  await b.close();
});

test('errors go only to the sender and never change seq (E1-TC-05..07)', async () => {
  const { a, b, room } = await pair(hooked.port);
  a.send({ type: 'move', room, col: 'x' });
  assert.equal((await a.next()).code, 'invalid_message');
  a.send({ type: 'move', room, col: 8 });
  assert.equal((await a.next()).code, 'invalid_column');
  a.send({ type: 'move', room, col: -1 });
  assert.equal((await a.next()).code, 'invalid_column');
  a.send({ type: 'move', room: 'ZZZZZZ', col: 1 });
  assert.equal((await a.next()).code, 'invalid_message');
  a.ws.send('not json');
  assert.equal((await a.next()).code, 'invalid_message');
  b.send({ type: 'move', room, col: 0 });
  assert.equal((await b.next()).code, 'not_your_turn');
  // Nothing leaked to the other side and seq is still 0: the next valid move gives seq 1.
  a.send({ type: 'move', room, col: 3 });
  const sa = await a.next();
  const sb = await b.next();
  assert.equal(sa.type, 'state');
  assert.equal(sb.type, 'state');
  assert.equal(sa.seq, 1);
  await a.close();
  await b.close();
});

test('third client is a spectator and cannot move; nicks are validated', async () => {
  const { a, b, room } = await pair(hooked.port);
  const c = await Client.open(hooked.port);
  c.send({ type: 'join', room, nick: '<b>x</b>' });
  const sc = await c.next();
  assert.equal(sc.role, 'spectator');
  assert.equal(sc.nick, '<b>x</b>');
  const stc = await c.next();
  assert.equal(stc.spectators, 1);
  assert.equal((await a.next()).spectators, 1);
  assert.equal((await b.next()).spectators, 1);
  c.send({ type: 'move', room, col: 0 });
  assert.equal((await c.next()).code, 'spectator_cannot_move');

  const d = await Client.open(hooked.port);
  d.send({ type: 'create', nick: '<img src=x onerror=alert(1)>' });
  assert.equal((await d.next()).code, 'nick_invalid');
  for (const client of [a, b, c, d]) await client.close();
});

test('__clock is rejected without TEST_HOOKS', async () => {
  const c = await Client.open(plain.port);
  c.send({ type: '__clock', advance_ms: 61000 });
  assert.equal((await c.next()).code, 'invalid_message');
  await c.close();
});

test('rate limit: the 11th message in a second gets rate_limited and the socket stays open', async () => {
  const c = await Client.open(hooked.port);
  for (let i = 0; i < 12; i++) c.ws.send('nope');
  const codes: string[] = [];
  for (let i = 0; i < 12; i++) codes.push(String((await c.next()).code));
  assert.deepEqual(codes.slice(0, 10), Array(10).fill('invalid_message'));
  assert.deepEqual(codes.slice(10), ['rate_limited', 'rate_limited']);
  await delay(1100);
  c.send({ type: 'create', nick: 'Ana' });
  assert.equal((await c.next()).type, 'session');
  await c.close();
});

test('resume within 60 s re-binds the player (E1-TC-09)', async () => {
  const { a, b, room, tokenA } = await pair(hooked.port);
  a.send({ type: 'move', room, col: 3 });
  await a.next();
  await b.next();
  await a.close();
  const dropped = await b.next();
  assert.deepEqual(dropped.players, [
    { nick: 'Ana', color: 'R', connected: false },
    { nick: 'Beto', color: 'A', connected: true },
  ]);
  b.send({ type: '__clock', advance_ms: 30000 });
  await delay(50);

  const a2 = await Client.open(hooked.port);
  a2.send({ type: 'resume', room, token: tokenA });
  const session = await a2.next();
  assert.equal(session.type, 'session');
  assert.equal(session.role, 'R');
  assert.equal(session.token, tokenA);
  const state = await a2.next();
  assert.equal(state.type, 'state');
  assert.equal(state.seq, 1);
  assert.equal(state.status, 'playing');
  const seenByB = await b.next();
  assert.equal((seenByB.players as { connected: boolean }[])[0].connected, true);

  b.send({ type: 'move', room, col: 4 });
  assert.equal((await b.next()).seq, 2);
  assert.equal((await a2.next()).seq, 2);
  await a2.close();
  await b.close();
});

test('no resume after 61 s: forfeit, winner is the other color (E1-TC-10)', async () => {
  const { a, b, room } = await pair(hooked.port);
  await a.close();
  await b.next();
  b.send({ type: '__clock', advance_ms: 61000 });
  const forfeit = await b.next();
  assert.equal(forfeit.type, 'state');
  assert.equal(forfeit.status, 'forfeit');
  assert.equal(forfeit.winner, 'A');
  assert.equal(forfeit.turn, null);
  const final = logLines().filter((l) => l.room === room && l.final === true);
  assert.equal(final.length, 1);
  assert.equal(final[0].status, 'forfeit');
  await b.close();
});

test('rematch swaps colors and restarts at seq 0 (E1-RF-09)', async () => {
  const { a, b, room } = await pair(hooked.port);
  await play(a, b, room, [3, 4, 3, 4, 3, 4, 3]);
  a.send({ type: 'move', room, col: 0 });
  assert.equal((await a.next()).code, 'game_over');

  a.send({ type: 'rematch', room });
  await delay(50);
  assert.equal(a.pending(), 0);
  assert.equal(b.pending(), 0);
  b.send({ type: 'rematch', room });

  const sa = await a.next();
  assert.equal(sa.type, 'session');
  assert.equal(sa.role, 'A');
  const sb = await b.next();
  assert.equal(sb.type, 'session');
  assert.equal(sb.role, 'R');
  const stA = await a.next();
  const stB = await b.next();
  assert.deepEqual(stA, stB);
  assert.equal(stA.type, 'state');
  assert.equal(stA.seq, 0);
  assert.equal(stA.status, 'playing');
  assert.equal(stA.turn, 'R');
  assert.deepEqual(
    (stA.players as { nick: string; color: string }[]).map((p) => p.nick + ':' + p.color),
    ['Beto:R', 'Ana:A'],
  );

  // The 8 log lines of the first game: 7 moves plus the final line.
  const lines = logLines().filter((l) => l.room === room);
  assert.equal(lines.length, 8);
  assert.equal(lines[7].final, true);
  assert.equal(lines[7].status, 'win');
  await a.close();
  await b.close();
});
