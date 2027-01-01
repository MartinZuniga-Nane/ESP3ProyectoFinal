// Regresión E1-RF-08/09: un voto de revancha no sobrevive a la desconexión de quien lo emitió.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stateHash } from '../server/engine.ts';
import type { MoveLog } from '../server/movelog.ts';
import { Rooms } from '../server/rooms.ts';
import type { Client } from '../server/rooms.ts';

// Hash del estado inicial (oráculo).
const INITIAL_HASH = '7b96c000e195af763632d8bcc128fcb1dd952b1d3486772427611579b40ee6f7';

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

function finishedGame() {
  const rooms = new Rooms(nullLog);
  const ana = fake();
  const code = rooms.create(ana, 'Ana');
  assert.ok(code);
  const luis = fake();
  assert.equal(rooms.join(luis, code, 'Luis'), null);
  [3, 4, 3, 4, 3, 4, 3].forEach((col, i) => {
    assert.equal(rooms.move(i % 2 === 0 ? ana : luis, code, col), null);
  });
  assert.equal(rooms.getState(code)!.status, 'win');
  return { rooms, code, ana, luis };
}

test('voto de revancha + desconexión: la revancha no arranca con un asiento desconectado', () => {
  const { rooms, code, ana, luis } = finishedGame();
  const anaToken = ana.msgs[0]!['token'];
  assert.equal(rooms.rematch(ana, code), null);
  rooms.disconnect(ana);
  // Luis acepta, pero el voto de Ana se retiró: la partida no se reinicia.
  assert.equal(rooms.rematch(luis, code), null);
  assert.equal(rooms.getState(code)!.status, 'win');
  assert.equal(rooms.getState(code)!.seq, 7);

  // Ana vuelve y debe votar de nuevo; entonces sí arranca, con ambos conectados.
  const ana2 = fake();
  assert.equal(rooms.resume(ana2, code, anaToken), null);
  assert.equal(rooms.getState(code)!.status, 'win');
  assert.equal(rooms.rematch(ana2, code), null);
  const s = rooms.getState(code)!;
  assert.equal(s.seq, 0);
  assert.equal(s.status, 'playing');
  assert.equal(stateHash(s), INITIAL_HASH);
  const last = ana2.msgs[ana2.msgs.length - 1]!;
  assert.equal(last['type'], 'state');
  assert.deepEqual(last['players'].map((p: Msg) => p['connected']), [true, true]);
});
