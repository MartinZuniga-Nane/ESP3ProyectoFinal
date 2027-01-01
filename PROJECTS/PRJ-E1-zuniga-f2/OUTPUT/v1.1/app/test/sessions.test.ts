// Pruebas de sesiones, reloj inyectable, reconexión y abandono (E1-RF-08, E1-TC-09..10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stateHash } from '../server/engine.ts';
import type { FinalEntry, MoveEntry, MoveLog } from '../server/movelog.ts';
import { parseMessage } from '../server/protocol.ts';
import { Rooms } from '../server/rooms.ts';
import type { Client } from '../server/rooms.ts';
import { OffsetClock, RECONNECT_WINDOW_MS, Sessions } from '../server/sessions.ts';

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

function last(c: FakeClient, type: string): Msg {
  for (let i = c.msgs.length - 1; i >= 0; i--) if (c.msgs[i]!['type'] === type) return c.msgs[i]!;
  throw new Error('sin mensaje ' + type);
}

// Sala con Ana (R) y Luis (A), tres jugadas hechas: seq 3 y turno de A.
function setup(testHooks = true) {
  const finals: FinalEntry[] = [];
  const log: MoveLog = {
    appendMove(_e: MoveEntry) {},
    appendFinal(e: FinalEntry) {
      finals.push(e);
    },
  };
  const rooms = new Rooms(log);
  const clock = new OffsetClock(() => 0);
  const sessions = new Sessions(rooms, clock, { testHooks });
  const ana = fake();
  const code = rooms.create(ana, 'Ana');
  assert.ok(code);
  const luis = fake();
  assert.equal(rooms.join(luis, code, 'Luis'), null);
  assert.equal(rooms.move(ana, code, 3), null);
  assert.equal(rooms.move(luis, code, 4), null);
  assert.equal(rooms.move(ana, code, 3), null);
  return { finals, rooms, clock, sessions, ana, luis, code };
}

test('la ventana de reconexión es de 60 000 ms', () => {
  assert.equal(RECONNECT_WINDOW_MS, 60000);
});

test('cierre de socket: connected:false difundido', () => {
  const { sessions, ana, luis } = setup();
  sessions.handleClose(luis);
  const players = last(ana, 'state')['players'];
  assert.deepEqual(players, [
    { nick: 'Ana', color: 'R', connected: true },
    { nick: 'Luis', color: 'A', connected: false },
  ]);
});

test('resume a los 30 s: session + state con seq 3 y la partida continúa (E1-TC-09)', () => {
  const { sessions, rooms, ana, luis, code } = setup();
  const token = luis.msgs[0]!['token'];
  sessions.handleClose(luis);
  assert.equal(sessions.clockMessage(ana, 30000), null);
  assert.equal(rooms.getState(code)!.status, 'playing');

  const luis2 = fake();
  assert.equal(sessions.resume(luis2, code, token), null);
  assert.equal(luis2.msgs[0]!['type'], 'session');
  assert.equal(luis2.msgs[0]!['role'], 'A');
  assert.equal(luis2.msgs[0]!['token'], token);
  assert.equal(luis2.msgs[1]!['type'], 'state');
  assert.equal(luis2.msgs[1]!['seq'], 3);
  assert.equal(last(ana, 'state')['players'][1]['connected'], true);

  // Ya no hay abandono pendiente aunque pase mucho tiempo.
  assert.equal(sessions.clockMessage(ana, 120000), null);
  assert.equal(rooms.getState(code)!.status, 'playing');
  assert.equal(rooms.move(luis2, code, 4), null);
  assert.equal(last(ana, 'state')['seq'], 4);
});

test('en 60 000 ms exactos el resume se acepta', () => {
  const { sessions, rooms, ana, luis, code } = setup();
  const token = luis.msgs[0]!['token'];
  sessions.handleClose(luis);
  assert.equal(sessions.clockMessage(ana, RECONNECT_WINDOW_MS), null);
  assert.equal(rooms.getState(code)!.status, 'playing');
  assert.equal(sessions.resume(fake(), code, token), null);
  assert.equal(rooms.getState(code)!.status, 'playing');
});

test('sin resume a los 61 s: forfeit con winner R (E1-TC-10)', () => {
  const { sessions, rooms, finals, ana, luis, code } = setup();
  const boardBefore = rooms.getState(code)!.board;
  sessions.handleClose(luis);
  assert.equal(sessions.clockMessage(ana, 60000), null);
  assert.equal(rooms.getState(code)!.status, 'playing');
  assert.equal(sessions.clockMessage(ana, 1000), null);

  const s = last(ana, 'state');
  assert.equal(s['status'], 'forfeit');
  assert.equal(s['winner'], 'R');
  assert.equal(s['turn'], null);
  assert.equal(s['seq'], 3);
  assert.deepEqual(s['board'], boardBefore);
  assert.deepEqual(s['win_cells'], []);

  assert.equal(finals.length, 1);
  assert.equal(finals[0]!.status, 'forfeit');
  assert.equal(finals[0]!.seq, 3);
  assert.equal(finals[0]!.state_hash, stateHash(rooms.getState(code)!));

  // No se vuelve a abandonar ni a registrar.
  assert.equal(sessions.clockMessage(ana, 60000), null);
  assert.equal(finals.length, 1);
});

test('resume tras vencer el plazo: se evalúa el abandono y el jugador ve forfeit', () => {
  const { sessions, rooms, clock, luis, code } = setup();
  const token = luis.msgs[0]!['token'];
  sessions.handleClose(luis);
  clock.advance!(61000);
  const luis2 = fake();
  assert.equal(sessions.resume(luis2, code, token), null);
  assert.equal(last(luis2, 'state')['status'], 'forfeit');
  assert.equal(last(luis2, 'state')['winner'], 'R');
  assert.equal(rooms.getState(code)!.seq, 3);
});

test('resume con token inválido => invalid_message y no cambia nada', () => {
  const { sessions, rooms, ana, luis, code } = setup();
  sessions.handleClose(luis);
  const before = stateHash(rooms.getState(code)!);
  const intruder = fake();
  assert.equal(sessions.resume(intruder, code, 'no-es-el-token'), 'invalid_message');
  assert.equal(intruder.msgs.length, 1);
  assert.equal(intruder.msgs[0]!['type'], 'error');
  assert.equal(intruder.msgs[0]!['code'], 'invalid_message');
  assert.equal(stateHash(rooms.getState(code)!), before);
  assert.equal(last(ana, 'state')['players'][1]['connected'], false);
  // Sala desconocida.
  assert.equal(sessions.resume(fake(), 'ZZZZZZ', 'x'), 'invalid_message');
});

test('__clock sin TEST_HOOKS => invalid_message y el reloj no avanza', () => {
  const { sessions, rooms, clock, ana, luis, code } = setup(false);
  sessions.handleClose(luis);
  const t0 = clock.now();
  assert.equal(sessions.clockMessage(ana, 61000), 'invalid_message');
  assert.equal(last(ana, 'error')['code'], 'invalid_message');
  assert.equal(clock.now(), t0);
  assert.equal(rooms.getState(code)!.status, 'playing');
  // El parseo tampoco lo admite sin TEST_HOOKS.
  assert.deepEqual(parseMessage('{"type":"__clock","advance_ms":61000}'), {
    ok: false,
    code: 'invalid_message',
  });
});

test('__clock con TEST_HOOKS valida advance_ms', () => {
  const { sessions, clock, ana } = setup();
  const t0 = clock.now();
  assert.equal(sessions.clockMessage(ana, 'x'), 'invalid_message');
  assert.equal(sessions.clockMessage(ana, -5), 'invalid_message');
  assert.equal(clock.now(), t0);
  assert.equal(sessions.clockMessage(ana, 250), null);
  assert.equal(clock.now(), t0 + 250);
});

test('la salida de un espectador no inicia ningún abandono', () => {
  const { sessions, rooms, ana, code } = setup();
  const eva = fake();
  assert.equal(rooms.join(eva, code, 'Eva'), null);
  sessions.handleClose(eva);
  assert.equal(sessions.clockMessage(ana, 120000), null);
  assert.equal(rooms.getState(code)!.status, 'playing');
});
