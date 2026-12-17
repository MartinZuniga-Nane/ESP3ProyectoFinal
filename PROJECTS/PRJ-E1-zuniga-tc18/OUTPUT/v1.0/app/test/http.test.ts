// Pruebas de T-04: registro JSONL, superficie HTTP y composición WebSocket
// (E1-RF-04, 07, 08, 09, 11; E1-RNF-02, E1-RNF-03). Los servidores escuchan en un puerto
// efímero sobre un cliente de prueba temporal. Solo se embeben las secuencias y hashes usados.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { WebSocket } from "ws";
import type { RawData } from "ws";
import { applyMove, forfeit, newGame, stateHash } from "../server/engine.ts";
import type { Game } from "../server/engine.ts";
import { createHttpHandler } from "../server/http.ts";
import { configFromEnv, startServer } from "../server/main.ts";
import type { RunningServer } from "../server/main.ts";
import { createMoveLog } from "../server/movelog.ts";

const INITIAL_HASH = "c0ed0d6305ed39d5a73ade87dec83ac095a7f3ef3e7c6b91f457c6db12c039bc";
const TC01_COLS = [3, 4, 3, 4, 3, 4, 3];
const TC01_HASH = "56cfdf23fb7ab71e85f4d83bb06f790dd0f410ece47aa836b30b891589d5690a";
const TOKEN_RE = /^[0-9a-f]{32}$/;
const ROOM_RE = /^[A-Z2-9]{6}$/;

type Msg = Record<string, unknown>;

// Cliente de prueba temporal (no depende de WORK/client) y un archivo fuera de él.
const base = mkdtempSync(join(tmpdir(), "c4-t04-"));
const clientDir = join(base, "client");
const logPath = join(base, "moves.jsonl");
mkdirSync(join(clientDir, "styles"), { recursive: true });
writeFileSync(join(clientDir, "index.html"), '<!doctype html><title>c4</title><script type="module" src="/client/app.ts"></script>\n');
writeFileSync(join(clientDir, "app.ts"), "export const n: number = 1;\nexport function f(x: string): string {\n  return x;\n}\n");
writeFileSync(join(clientDir, "styles", "a.css"), "body { color: #eef1ff; }\n");
writeFileSync(join(base, "secret.txt"), "SECRET-OUTSIDE-CLIENT");

let plain: Server;
let plainPort = 0;
let app: RunningServer;

before(async () => {
  plain = createServer(createHttpHandler(clientDir));
  plain.listen(0, "127.0.0.1");
  await once(plain, "listening");
  plainPort = (plain.address() as AddressInfo).port;
  app = await startServer({ port: 0, host: "127.0.0.1", movesLog: logPath, testHooks: true, clientDir });
});

after(async () => {
  await app.close();
  plain.closeAllConnections();
  await new Promise<void>((done) => plain.close(() => done()));
  rmSync(base, { recursive: true, force: true });
});

interface Res {
  status: number;
  type: string;
  body: string;
}

/** Petición HTTP con la ruta tal cual (sin la normalización de fetch). */
function get(port: number, path: string, method: string = "GET"): Promise<Res> {
  return new Promise((done, fail) => {
    const req = request({ host: "127.0.0.1", port, path, method }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () =>
        done({
          status: res.statusCode ?? 0,
          type: String(res.headers["content-type"] ?? ""),
          body: Buffer.concat(chunks).toString("utf8"),
        }),
      );
    });
    req.on("error", fail);
    req.end();
  });
}

interface Client {
  ws: WebSocket;
  send(o: unknown): void;
  next(ms?: number): Promise<Msg>;
  close(): Promise<void>;
}

async function connect(port: number): Promise<Client> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const queue: Msg[] = [];
  const waiters: Array<(m: Msg) => void> = [];
  ws.on("message", (data: RawData) => {
    const m = JSON.parse(data.toString()) as Msg;
    const w = waiters.shift();
    if (w !== undefined) w(m);
    else queue.push(m);
  });
  await once(ws, "open");
  return {
    ws,
    send(o: unknown): void {
      ws.send(typeof o === "string" ? o : JSON.stringify(o));
    },
    next(ms: number = 3000): Promise<Msg> {
      const q = queue.shift();
      if (q !== undefined) return Promise.resolve(q);
      return new Promise((done, fail) => {
        const w = (m: Msg): void => {
          clearTimeout(timer);
          done(m);
        };
        const timer = setTimeout(() => {
          const i = waiters.indexOf(w);
          if (i >= 0) waiters.splice(i, 1);
          fail(new Error("tiempo agotado esperando un mensaje"));
        }, ms);
        waiters.push(w);
      });
    },
    async close(): Promise<void> {
      if (ws.readyState === WebSocket.CLOSED) return;
      const closed = once(ws, "close");
      ws.close();
      await closed;
    },
  };
}

/** Lee el siguiente mensaje y comprueba su tipo y campos. */
async function expectMsg(c: Client, type: string, fields: Msg = {}): Promise<Msg> {
  const m = await c.next();
  assert.equal(m.type, type, JSON.stringify(m));
  for (const [k, v] of Object.entries(fields)) assert.deepEqual(m[k], v, `${k} en ${JSON.stringify(m)}`);
  return m;
}

/** Beto crea (R) y Ana se une (A); se consumen session y state de ambos. */
async function setupGame(port: number): Promise<{ r: Client; a: Client; room: string; aToken: string }> {
  const r = await connect(port);
  r.send({ type: "create", nick: "Beto" });
  const s = await expectMsg(r, "session", { role: "R", nick: "Beto" });
  assert.match(String(s.token), TOKEN_RE);
  const room = String(s.room);
  assert.match(room, ROOM_RE);
  await expectMsg(r, "state", {
    room,
    seq: 0,
    status: "playing",
    turn: "R",
    spectators: 0,
    players: [{ nick: "Beto", color: "R", connected: true }],
  });
  const a = await connect(port);
  a.send({ type: "join", room, nick: "Ana" });
  const sa = await expectMsg(a, "session", { room, role: "A", nick: "Ana" });
  assert.match(String(sa.token), TOKEN_RE);
  const players = [
    { nick: "Beto", color: "R", connected: true },
    { nick: "Ana", color: "A", connected: true },
  ];
  await expectMsg(a, "state", { room, seq: 0, players });
  await expectMsg(r, "state", { room, seq: 0, players });
  return { r, a, room, aToken: String(sa.token) };
}

/** Juega alternando R/A desde seq 0; cada jugada debe llegar como state a todos. */
async function playCols(room: string, r: Client, a: Client, others: Client[], cols: number[]): Promise<Msg> {
  let last: Msg = {};
  for (let i = 0; i < cols.length; i++) {
    (i % 2 === 0 ? r : a).send({ type: "move", room, col: cols[i] });
    for (const c of [r, a, ...others]) last = await expectMsg(c, "state", { seq: i + 1 });
  }
  return last;
}

function readLog(room: string): Msg[] {
  return readFileSync(logPath, "utf8")
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l) as Msg)
    .filter((l) => l.room === room);
}

test("E1-TC-16: /healthz → 200 ok; /admin y cualquier otra ruta → 404", async () => {
  const h = await get(plainPort, "/healthz");
  assert.equal(h.status, 200);
  assert.equal(h.body, "ok");
  const paths = [
    "/admin",
    "/admin/exec?cmd=ls",
    "/ADMIN",
    "/server/main.ts",
    "/package.json",
    "/index.html",
    "/client",
    "/client/",
    "/ws",
    "/healthz/x",
  ];
  for (const p of paths) assert.equal((await get(plainPort, p)).status, 404, p);
});

test("HTTP: HEAD /healthz → 200 sin cuerpo; métodos distintos de GET/HEAD → 404", async () => {
  const h = await get(plainPort, "/healthz", "HEAD");
  assert.equal(h.status, 200);
  assert.equal(h.body, "");
  assert.equal((await get(plainPort, "/healthz", "POST")).status, 404);
  assert.equal((await get(plainPort, "/admin", "POST")).status, 404);
  assert.equal((await get(plainPort, "/", "DELETE")).status, 404);
});

test("HTTP: GET / sirve index.html y /client/ los estáticos; .ts → text/javascript sin tipos", async () => {
  const home = await get(plainPort, "/");
  assert.equal(home.status, 200);
  assert.ok(home.type.startsWith("text/html"), home.type);
  assert.ok(home.body.includes("/client/app.ts"));
  const js = await get(plainPort, "/client/app.ts");
  assert.equal(js.status, 200);
  assert.ok(js.type.startsWith("text/javascript"), js.type);
  assert.ok(js.body.includes("export const n"));
  assert.ok(!js.body.includes(": number"));
  assert.ok(!js.body.includes(": string"));
  const css = await get(plainPort, "/client/styles/a.css");
  assert.equal(css.status, 200);
  assert.ok(css.type.startsWith("text/css"), css.type);
  assert.equal((await get(plainPort, "/client/missing.ts")).status, 404);
  assert.equal((await get(plainPort, "/client/styles")).status, 404);
});

test("HTTP: path traversal fuera de client/ → 404 sin filtrar contenido", async () => {
  const attempts = [
    "/client/../secret.txt",
    "/client/..%2fsecret.txt",
    "/client/..%2Fsecret.txt",
    "/client/%2e%2e/secret.txt",
    "/client/%2e%2e%2fsecret.txt",
    "/client/styles/..%2f..%2fsecret.txt",
    "/client/styles/../../secret.txt",
    "/client/%2Fetc%2Fpasswd",
    "/client/a.css%00.ts",
    "/client/%E0%A4%A",
  ];
  for (const p of attempts) {
    const r = await get(plainPort, p);
    assert.equal(r.status, 404, p);
    assert.ok(!r.body.includes("SECRET"), p);
  }
});

test("E1-RF-11: movelog escribe una línea por jugada y la línea final", () => {
  const path = join(base, "unit.jsonl");
  const log = createMoveLog(path);
  let g = newGame();
  log.final("ABC234", g); // en juego: no escribe
  for (const col of TC01_COLS) {
    const color = g.turn;
    if (color === null) throw new Error("partida terminada");
    const r = applyMove(g, color, col);
    if (!r.ok) throw new Error(r.error);
    g = r.game;
    log.move("ABC234", color, col, g);
  }
  const lines = readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l) as Msg);
  assert.equal(lines.length, 8);
  assert.deepEqual(Object.keys(lines[0]), ["room", "seq", "color", "col", "state_hash"]);
  assert.deepEqual(lines.map((l) => l.seq), [1, 2, 3, 4, 5, 6, 7, 7]);
  assert.deepEqual(lines[6], { room: "ABC234", seq: 7, color: "R", col: 3, state_hash: TC01_HASH });
  assert.deepEqual(Object.keys(lines[7]), ["room", "seq", "final", "status", "state_hash"]);
  assert.deepEqual(lines[7], { room: "ABC234", seq: 7, final: true, status: "win", state_hash: TC01_HASH });
  const f = forfeit(newGame(), "A");
  log.final("XYZ789", f);
  const last = readFileSync(path, "utf8").trim().split("\n").pop() ?? "";
  assert.deepEqual(JSON.parse(last), { room: "XYZ789", seq: 0, final: true, status: "forfeit", state_hash: stateHash(f) });
});

test("configFromEnv: valores por defecto y lectura de PORT, HOST, MOVES_LOG y TEST_HOOKS", () => {
  const d = configFromEnv({});
  assert.equal(d.port, 8080);
  assert.equal(d.host, "127.0.0.1");
  assert.equal(d.movesLog, resolve("./moves.jsonl"));
  assert.equal(d.testHooks, false);
  const c = configFromEnv({ PORT: "9090", HOST: "0.0.0.0", MOVES_LOG: "x.jsonl", TEST_HOOKS: "1" });
  assert.equal(c.port, 9090);
  assert.equal(c.host, "0.0.0.0");
  assert.equal(c.movesLog, resolve("x.jsonl"));
  assert.equal(c.testHooks, true);
  assert.equal(configFromEnv({ PORT: "abc", TEST_HOOKS: "true" }).port, 8080);
  assert.equal(configFromEnv({ TEST_HOOKS: "true" }).testHooks, false);
});

test("Servidor completo: /healthz → 200 y /admin → 404", async () => {
  assert.equal((await get(app.port, "/healthz")).status, 200);
  assert.equal((await get(app.port, "/admin")).status, 404);
  assert.equal((await get(app.port, "/ws")).status, 404);
});

test("E1-TC-01 por WS: session antes de state, difusión a la sala, errores solo al emisor, JSONL y revancha", async () => {
  const { r, a, room } = await setupGame(app.port);
  const s = await connect(app.port);
  s.send({ type: "join", room, nick: "Eva" });
  await expectMsg(s, "session", { room, role: "spectator", nick: "Eva" });
  for (const c of [s, r, a]) await expectMsg(c, "state", { seq: 0, spectators: 1 });

  // E1-RF-04: errores solo al emisor y sin cambiar seq.
  s.send({ type: "move", room, col: 0 });
  await expectMsg(s, "error", { code: "spectator_cannot_move" });
  s.send("{no es json");
  await expectMsg(s, "error", { code: "invalid_message" });
  s.send({ type: "move", room: "ABCDE", col: 0 });
  await expectMsg(s, "error", { code: "invalid_message" });
  a.send({ type: "move", room, col: 3 });
  await expectMsg(a, "error", { code: "not_your_turn" });
  r.send({ type: "move", room, col: 7 });
  await expectMsg(r, "error", { code: "invalid_column" });
  r.send({ type: "move", room, col: "x" });
  await expectMsg(r, "error", { code: "invalid_message" });

  // E1-RF-07: cada jugada llega como state con seq creciente a jugadores y espectador.
  const last = await playCols(room, r, a, [s], TC01_COLS);
  assert.equal(last.status, "win");
  assert.equal(last.winner, "R");
  assert.equal(last.turn, null);
  assert.deepEqual(last.board, [".......", ".......", "...R...", "...RA..", "...RA..", "...RA.."]);
  assert.deepEqual(last.win_cells, [[2, 3], [3, 3], [4, 3], [5, 3]]);
  assert.equal(stateHash(last as unknown as Game), TC01_HASH);
  a.send({ type: "move", room, col: 0 });
  await expectMsg(a, "error", { code: "game_over" });

  // E1-RF-11: 7 líneas de jugada y la final con el hash del oráculo.
  const lines = readLog(room);
  assert.equal(lines.length, 8);
  assert.deepEqual(Object.keys(lines[0]), ["room", "seq", "color", "col", "state_hash"]);
  assert.deepEqual(lines.slice(0, 7).map((l) => l.col), TC01_COLS);
  assert.deepEqual(lines[6], { room, seq: 7, color: "R", col: 3, state_hash: TC01_HASH });
  assert.deepEqual(lines[7], { room, seq: 7, final: true, status: "win", state_hash: TC01_HASH });

  // E1-RF-09: revancha con colores intercambiados; session nuevo antes del state.
  r.send({ type: "rematch", room });
  a.send({ type: "rematch", room });
  await expectMsg(a, "session", { room, role: "R", nick: "Ana" });
  await expectMsg(r, "session", { room, role: "A", nick: "Beto" });
  const players = [
    { nick: "Ana", color: "R", connected: true },
    { nick: "Beto", color: "A", connected: true },
  ];
  for (const c of [a, r, s]) {
    const st = await expectMsg(c, "state", { seq: 0, status: "playing", turn: "R", players });
    assert.equal(stateHash(st as unknown as Game), INITIAL_HASH);
  }
  for (const c of [r, a, s]) await c.close();
});

test("E1-TC-09/10 por WS: connected:false, resume a los 30 s y forfeit sin resume a los 61 s", async () => {
  const { r, a, room, aToken } = await setupGame(app.port);
  await playCols(room, r, a, [], [3, 4, 3]);
  await a.close();
  const d = await expectMsg(r, "state", { seq: 3, status: "playing" });
  assert.deepEqual((d.players as Msg[]).map((p) => p.connected), [true, false]);

  r.send({ type: "__clock", advance_ms: 30_000 });
  const a2 = await connect(app.port);
  a2.send({ type: "resume", room, token: aToken });
  await expectMsg(a2, "session", { room, token: aToken, role: "A", nick: "Ana" });
  const back = await expectMsg(a2, "state", { seq: 3, status: "playing", turn: "A" });
  assert.deepEqual((back.players as Msg[]).map((p) => p.connected), [true, true]);
  await expectMsg(r, "state", { seq: 3 });

  await a2.close();
  const d2 = await expectMsg(r, "state", { seq: 3 });
  assert.deepEqual((d2.players as Msg[]).map((p) => p.connected), [true, false]);
  r.send({ type: "__clock", advance_ms: 61_000 });
  const f = await expectMsg(r, "state", { seq: 3, status: "forfeit", winner: "R", turn: null, win_cells: [] });
  const lines = readLog(room);
  assert.deepEqual(lines[lines.length - 1], {
    room,
    seq: 3,
    final: true,
    status: "forfeit",
    state_hash: stateHash(f as unknown as Game),
  });

  // Vencido el plazo, el token ya no permite resume.
  const a3 = await connect(app.port);
  a3.send({ type: "resume", room, token: aToken });
  await expectMsg(a3, "error", { code: "invalid_message" });
  await a3.close();
  await r.close();
});

test("E1-RNF-02: el 11.º mensaje de una ráfaga recibe rate_limited y el socket sigue abierto", async () => {
  const c = await connect(app.port);
  for (let i = 0; i < 11; i++) c.send("nope");
  for (let i = 0; i < 10; i++) await expectMsg(c, "error", { code: "invalid_message" });
  await expectMsg(c, "error", { code: "rate_limited" });
  assert.equal(c.ws.readyState, WebSocket.OPEN);
  await c.close();
});

test("__clock sin TEST_HOOKS → invalid_message", async () => {
  const srv = await startServer({
    port: 0,
    host: "127.0.0.1",
    movesLog: join(base, "nohooks.jsonl"),
    testHooks: false,
    clientDir,
  });
  try {
    const c = await connect(srv.port);
    c.send({ type: "__clock", advance_ms: 61_000 });
    await expectMsg(c, "error", { code: "invalid_message" });
    await c.close();
  } finally {
    await srv.close();
  }
});
