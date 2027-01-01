// Pruebas de salas, roles, difusión, revancha y registro (E1-RF-01/02/07/09/11).
// Hashes del oráculo E1-TC-01 y estado inicial incrustados; no se lee INPUT/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stateHash } from '../server/engine.ts';
import type { GameState } from '../server/engine.ts';
import { FileMoveLog } from '../server/movelog.ts';
import type { MoveLog } from '../server/movelog.ts';
import { CODE_ALPHABET, Rooms } from '../server/rooms.ts';
import type { Client } from '../server/rooms.ts';

const INITIAL_HASH = '7b96c000e195af763632d8bcc128fcb1dd952b1d3486772427611579b40ee6f7';
const TC01_HASH = 'b79ebca7e57891ca687b0a8eee899f8cd679b468f670984573ac7b511ea67f13';
const TC01_COLS = [3, 4, 3, 4, 3, 4, 3];

type Msg = Record<string, any>;

interface FakeClient extends Client {
  msgs: Msg[];
}

function fake(): FakeClient {
  const msgs: Msg[] = [];
  return {
    msgs,
    send(m: unknown) {
      msgs.push(m as Msg);
    },
  };
}

const nullLog: MoveLog = { appendMove() {}, appendFinal() {} };

function last(c: FakeClient, type: string): Msg {
  for (let i = c.msgs.length - 1; i >= 0; i--) if (c.msgs[i]!['type'] === type) return c.msgs[i]!;
  throw new Error('sin mensaje ' + type);
}

function lastError(c: FakeClient): string {
  return last(c, 'error')['code'];
}

// Crea sala con Ana (R) y une a Luis (A).
function duel(rooms: Rooms): { code: string; ana: FakeClient; luis: FakeClient } {
  const ana = fake();
  const code = rooms.create(ana, 'Ana');
  assert.ok(code);
  const luis = fake();
  assert.equal(rooms.join(luis, code, 'Luis'), null);
  return { code, ana, luis };
}

function playTc01(rooms: Rooms, code: string, ana: FakeClient, luis: FakeClient): void {
  TC01_COLS.forEach((col, i) => {
    assert.equal(rooms.move(i % 2 === 0 ? ana : luis, code, col), null);
  });
}

function stateOf(msg: Msg): GameState {
  return {
    board: msg['board'],
    seq: msg['seq'],
    status: msg['status'],
    turn: msg['turn'],
    winner: msg['winner'],
    win_cells: msg['win_cells'],
  };
}

test('1000 códigos: alfabeto y unicidad (E1-TC-13)', () => {
  const rooms = new Rooms(nullLog);
  const codes = new Set<string>();
  for (let i = 0; i < 1000; i++) {
    const c = fake();
    const code = rooms.create(c, 'p' + i);
    assert.ok(code);
    assert.match(code, /^[A-Z2-9]{6}$/);
    for (const ch of code) assert.ok(CODE_ALPHABET.includes(ch));
    assert.equal(last(c, 'session')['room'], code);
    codes.add(code);
  }
  assert.equal(codes.size, 1000);
});

test('roles R, A y spectator; session antes del primer state; token de 32 hex', () => {
  const rooms = new Rooms(nullLog);
  const { code, ana, luis } = duel(rooms);
  const eva = fake();
  assert.equal(rooms.join(eva, code, 'Eva'), null);

  assert.equal(ana.msgs[0]!['type'], 'session');
  assert.equal(ana.msgs[1]!['type'], 'state');
  assert.equal(ana.msgs[0]!['role'], 'R');
  assert.equal(luis.msgs[0]!['role'], 'A');
  assert.equal(eva.msgs[0]!['role'], 'spectator');
  assert.equal(eva.msgs[1]!['type'], 'state');
  assert.match(ana.msgs[0]!['token'], /^[0-9a-f]{32}$/);
  assert.notEqual(ana.msgs[0]!['token'], luis.msgs[0]!['token']);

  const st = last(ana, 'state');
  assert.equal(st['turn'], 'R');
  assert.equal(st['spectators'], 1);
  assert.deepEqual(st['players'], [
    { nick: 'Ana', color: 'R', connected: true },
    { nick: 'Luis', color: 'A', connected: true },
  ]);
});

test('el 9.º espectador recibe room_full (E1-TC-11)', () => {
  const rooms = new Rooms(nullLog);
  const { code, ana } = duel(rooms);
  for (let i = 0; i < 8; i++) assert.equal(rooms.join(fake(), code, 'e' + i), null);
  assert.equal(last(ana, 'state')['spectators'], 8);
  const ninth = fake();
  assert.equal(rooms.join(ninth, code, 'e9'), 'room_full');
  assert.equal(lastError(ninth), 'room_full');
  assert.equal(ninth.msgs.length, 1);
  assert.equal(last(ana, 'state')['spectators'], 8);
});

test('join a sala inexistente y apodo inválido', () => {
  const rooms = new Rooms(nullLog);
  const c = fake();
  assert.equal(rooms.join(c, 'ZZZZZZ', 'Ana'), 'invalid_message');
  assert.equal(rooms.create(c, ''), null);
  assert.equal(lastError(c), 'nick_invalid');
});

test('el move de un espectador da spectator_cannot_move y no cambia el estado', () => {
  const rooms = new Rooms(nullLog);
  const { code, ana } = duel(rooms);
  const eva = fake();
  rooms.join(eva, code, 'Eva');
  const before = ana.msgs.length;
  assert.equal(rooms.move(eva, code, 3), 'spectator_cannot_move');
  assert.equal(lastError(eva), 'spectator_cannot_move');
  assert.equal(ana.msgs.length, before);
  assert.equal(rooms.getState(code)!.seq, 0);
});

test('jugada válida difunde el mismo seq y estado a todos; errores solo al remitente', () => {
  const rooms = new Rooms(nullLog);
  const { code, ana, luis } = duel(rooms);
  const eva = fake();
  rooms.join(eva, code, 'Eva');
  assert.equal(rooms.move(luis, code, 3), 'not_your_turn');
  assert.equal(rooms.getState(code)!.seq, 0);
  assert.equal(rooms.move(ana, code, 3), null);
  for (const c of [ana, luis, eva]) {
    const s = last(c, 'state');
    assert.equal(s['seq'], 1);
    assert.equal(s['turn'], 'A');
  }
  assert.equal(rooms.move(ana, 'NOROOM', 3), 'invalid_message');
  assert.equal(rooms.move(ana, code, 'x'), 'not_your_turn');
  assert.equal(rooms.move(luis, code, 'x'), 'invalid_message');
  assert.equal(rooms.move(luis, code, 8), 'invalid_column');
  assert.equal(last(eva, 'state')['seq'], 1);
});

test('revancha: solo tras terminar, con ambos, roles invertidos y hash inicial (E1-TC-13)', () => {
  const rooms = new Rooms(nullLog);
  const { code, ana, luis } = duel(rooms);
  assert.equal(rooms.rematch(ana, code), 'invalid_message');
  playTc01(rooms, code, ana, luis);
  assert.equal(stateHash(rooms.getState(code)!), TC01_HASH);
  assert.equal(rooms.move(luis, code, 0), 'game_over');

  const anaToken = ana.msgs[0]!['token'];
  const before = ana.msgs.length;
  assert.equal(rooms.rematch(ana, code), null);
  assert.equal(ana.msgs.length, before); // falta el acuerdo de Luis
  assert.equal(rooms.rematch(luis, code), null);

  const aSession = ana.msgs[ana.msgs.length - 2]!;
  const aState = ana.msgs[ana.msgs.length - 1]!;
  assert.equal(aSession['type'], 'session');
  assert.equal(aSession['role'], 'A');
  assert.equal(aSession['token'], anaToken);
  assert.equal(aState['type'], 'state');
  const lSession = luis.msgs[luis.msgs.length - 2]!;
  assert.equal(lSession['type'], 'session');
  assert.equal(lSession['role'], 'R');

  assert.equal(stateHash(stateOf(aState)), INITIAL_HASH);
  assert.equal(stateHash(rooms.getState(code)!), INITIAL_HASH);
  assert.equal(aState['seq'], 0);
  assert.equal(aState['status'], 'playing');
  assert.equal(aState['turn'], 'R');
  assert.deepEqual(aState['win_cells'], []);
  assert.deepEqual(aState['players'], [
    { nick: 'Luis', color: 'R', connected: true },
    { nick: 'Ana', color: 'A', connected: true },
  ]);

  // Luis (ahora R) mueve primero.
  assert.equal(rooms.move(ana, code, 0), 'not_your_turn');
  assert.equal(rooms.move(luis, code, 0), null);
});

test('un espectador no puede pedir revancha', () => {
  const rooms = new Rooms(nullLog);
  const { code, ana, luis } = duel(rooms);
  const eva = fake();
  rooms.join(eva, code, 'Eva');
  playTc01(rooms, code, ana, luis);
  assert.equal(rooms.rematch(eva, code), 'spectator_cannot_move');
});

test('registro JSONL: jugadas y línea final con el hash del oráculo (E1-TC-01)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rooms-test-'));
  try {
    const path = join(dir, 'moves.jsonl');
    const rooms = new Rooms(new FileMoveLog(path));
    const { code, ana, luis } = duel(rooms);
    playTc01(rooms, code, ana, luis);
    assert.equal(rooms.move(luis, code, 0), 'game_over'); // no registra nada

    const lines = readFileSync(path, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Msg);
    assert.equal(lines.length, 8);
    assert.deepEqual(Object.keys(lines[0]!), ['room', 'seq', 'color', 'col', 'state_hash']);
    lines.slice(0, 7).forEach((l, i) => {
      assert.equal(l['room'], code);
      assert.equal(l['seq'], i + 1);
      assert.equal(l['color'], i % 2 === 0 ? 'R' : 'A');
      assert.equal(l['col'], TC01_COLS[i]);
      assert.match(l['state_hash'], /^[0-9a-f]{64}$/);
    });
    assert.equal(lines[6]!['state_hash'], TC01_HASH);
    assert.deepEqual(lines[7], {
      room: code,
      seq: 7,
      final: true,
      status: 'win',
      state_hash: TC01_HASH,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('forfeit: winner el otro color, turn null, board y seq sin cambio, línea final', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rooms-test-'));
  try {
    const path = join(dir, 'moves.jsonl');
    const rooms = new Rooms(new FileMoveLog(path));
    const { code, ana, luis } = duel(rooms);
    rooms.move(ana, code, 3);
    rooms.move(luis, code, 4);
    rooms.move(ana, code, 3);
    const boardBefore = rooms.getState(code)!.board;
    assert.equal(rooms.forfeit(code, 'A'), true);
    const s = last(ana, 'state');
    assert.equal(s['status'], 'forfeit');
    assert.equal(s['winner'], 'R');
    assert.equal(s['turn'], null);
    assert.equal(s['seq'], 3);
    assert.deepEqual(s['board'], boardBefore);
    assert.equal(rooms.forfeit(code, 'A'), false);

    const lines = readFileSync(path, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Msg);
    assert.equal(lines.length, 4);
    assert.equal(lines[3]!['final'], true);
    assert.equal(lines[3]!['status'], 'forfeit');
    assert.equal(lines[3]!['state_hash'], stateHash(rooms.getState(code)!));

    // Tras forfeit se puede pedir revancha.
    assert.equal(rooms.rematch(ana, code), null);
    assert.equal(rooms.rematch(luis, code), null);
    assert.equal(stateHash(rooms.getState(code)!), INITIAL_HASH);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('desconexión y resume: connected cambia y se reenvía session + state', () => {
  const rooms = new Rooms(nullLog);
  const { code, ana, luis } = duel(rooms);
  rooms.move(ana, code, 3);
  const token = luis.msgs[0]!['token'];
  assert.deepEqual(rooms.disconnect(luis), { room: code, role: 'A' });
  assert.equal(last(ana, 'state')['players'][1]['connected'], false);

  // Un token erróneo recibe error en SU cliente; no debe reutilizarse ese cliente después.
  const bad = fake();
  assert.equal(rooms.resume(bad, code, 'no-token'), 'invalid_message');
  assert.equal(lastError(bad), 'invalid_message');

  const luis2 = fake();
  assert.equal(rooms.resume(luis2, code, token), null);
  assert.equal(luis2.msgs[0]!['type'], 'session');
  assert.equal(luis2.msgs[0]!['role'], 'A');
  assert.equal(luis2.msgs[1]!['type'], 'state');
  assert.equal(luis2.msgs[1]!['seq'], 1);
  assert.equal(last(ana, 'state')['players'][1]['connected'], true);
  assert.equal(rooms.move(luis2, code, 4), null);
});
