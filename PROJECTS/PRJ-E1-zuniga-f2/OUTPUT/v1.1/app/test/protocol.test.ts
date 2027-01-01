// Pruebas de protocolo, validación de move, apodo y límite de ritmo (E1-RF-04, E1-RF-12, E1-RNF-02).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMove, initialState, stateHash } from '../server/engine.ts';
import type { Color, GameState } from '../server/engine.ts';
import { checkMove, errorMessage, isValidNick, parseMessage } from '../server/protocol.ts';
import { RATE_MAX_MESSAGES, RateLimiter } from '../server/ratelimit.ts';

function played(cols: number[]): GameState {
  let state = initialState();
  for (const c of cols) {
    const color: Color = state.seq % 2 === 0 ? 'R' : 'A';
    const r = applyMove(state, color, c);
    assert.ok(r.ok);
    if (r.ok) state = r.state;
  }
  return state;
}

function create(nick: string): unknown {
  return parseMessage(JSON.stringify({ type: 'create', nick }));
}

test('JSON no parseable o mal formado => invalid_message', () => {
  const bad = { ok: false, code: 'invalid_message' };
  assert.deepEqual(parseMessage('{no json'), bad);
  assert.deepEqual(parseMessage('null'), bad);
  assert.deepEqual(parseMessage('[]'), bad);
  assert.deepEqual(parseMessage('{}'), bad);
  assert.deepEqual(parseMessage('{"type":"nope"}'), bad);
  assert.deepEqual(parseMessage('{"type":"join","room":5,"nick":"a"}'), bad);
  assert.deepEqual(parseMessage('{"type":"create"}'), bad);
  assert.deepEqual(parseMessage('{"type":"move","col":1}'), bad);
  assert.deepEqual(parseMessage('{"type":"resume","room":"ABC234"}'), bad);
  assert.deepEqual(parseMessage('{"type":"rematch"}'), bad);
});

test('mensajes válidos se parsean', () => {
  assert.deepEqual(parseMessage('{"type":"create","nick":"Ana"}'), {
    ok: true,
    msg: { type: 'create', nick: 'Ana' },
  });
  assert.deepEqual(parseMessage('{"type":"join","room":"ABC234","nick":"Luis"}'), {
    ok: true,
    msg: { type: 'join', room: 'ABC234', nick: 'Luis' },
  });
  assert.deepEqual(parseMessage('{"type":"move","room":"ABC234","col":3}'), {
    ok: true,
    msg: { type: 'move', room: 'ABC234', col: 3 },
  });
  assert.deepEqual(parseMessage('{"type":"resume","room":"ABC234","token":"t"}'), {
    ok: true,
    msg: { type: 'resume', room: 'ABC234', token: 't' },
  });
  assert.deepEqual(parseMessage('{"type":"rematch","room":"ABC234"}'), {
    ok: true,
    msg: { type: 'rematch', room: 'ABC234' },
  });
});

test('__clock solo con TEST_HOOKS', () => {
  const raw = '{"type":"__clock","advance_ms":30000}';
  assert.deepEqual(parseMessage(raw), { ok: false, code: 'invalid_message' });
  assert.deepEqual(parseMessage(raw, { testHooks: false }), { ok: false, code: 'invalid_message' });
  assert.deepEqual(parseMessage(raw, { testHooks: true }), {
    ok: true,
    msg: { type: '__clock', advance_ms: 30000 },
  });
  assert.deepEqual(parseMessage('{"type":"__clock","advance_ms":"x"}', { testHooks: true }), {
    ok: false,
    code: 'invalid_message',
  });
});

test('apodo: 1 y 16 caracteres se aceptan; 0, 17 y 28 dan nick_invalid', () => {
  assert.deepEqual(create('a'), { ok: true, msg: { type: 'create', nick: 'a' } });
  const n16 = 'abcdefghijklmnop';
  assert.equal(n16.length, 16);
  assert.deepEqual(create(n16), { ok: true, msg: { type: 'create', nick: n16 } });
  assert.deepEqual(create(''), { ok: false, code: 'nick_invalid' });
  const n17 = 'abcdefghijklmnopq';
  assert.equal(n17.length, 17);
  assert.deepEqual(create(n17), { ok: false, code: 'nick_invalid' });
  const img = '<img src=x onerror=alert(1)>';
  assert.equal(img.length, 28);
  assert.deepEqual(create(img), { ok: false, code: 'nick_invalid' });
  // join aplica la misma regla.
  assert.deepEqual(parseMessage(JSON.stringify({ type: 'join', room: 'ABC234', nick: img })), {
    ok: false,
    code: 'nick_invalid',
  });
});

test('apodo de 16 caracteres con aspecto de HTML se acepta (se renderiza como texto)', () => {
  const html = '<i>negrita</i>xx';
  assert.equal([...html].length, 16);
  assert.deepEqual(create(html), { ok: true, msg: { type: 'create', nick: html } });
});

test('el apodo se cuenta en puntos de código, no en unidades UTF-16', () => {
  assert.equal(isValidNick('😀'.repeat(16)), true);
  assert.equal(isValidNick('😀'.repeat(17)), false);
});

test('move: sala desconocida => invalid_message', () => {
  assert.deepEqual(checkMove(null, 3), { ok: false, code: 'invalid_message' });
});

test('move: col=8 y col=-1 => invalid_column; col=x y decimal => invalid_message (E1-TC-07)', () => {
  const state = initialState();
  const before = stateHash(state);
  const ctx = { role: 'R' as const, state };
  assert.deepEqual(checkMove(ctx, 8), { ok: false, code: 'invalid_column' });
  assert.deepEqual(checkMove(ctx, -1), { ok: false, code: 'invalid_column' });
  assert.deepEqual(checkMove(ctx, 'x'), { ok: false, code: 'invalid_message' });
  assert.deepEqual(checkMove(ctx, 1.5), { ok: false, code: 'invalid_message' });
  assert.deepEqual(checkMove(ctx, undefined), { ok: false, code: 'invalid_message' });
  assert.equal(state.seq, 0);
  assert.equal(stateHash(state), before);
});

test('move: orden espectador > game_over > not_your_turn > col', () => {
  const won = played([3, 4, 3, 4, 3, 4, 3]);
  assert.deepEqual(checkMove({ role: 'spectator', state: won }, 'x'), {
    ok: false,
    code: 'spectator_cannot_move',
  });
  assert.deepEqual(checkMove({ role: 'A', state: won }, 'x'), { ok: false, code: 'game_over' });
  const fresh = initialState();
  assert.deepEqual(checkMove({ role: 'A', state: fresh }, 'x'), { ok: false, code: 'not_your_turn' });
  assert.deepEqual(checkMove({ role: 'A', state: fresh }, 99), { ok: false, code: 'not_your_turn' });
});

test('move: columna llena (E1-TC-06) y jugada válida', () => {
  const s = played([0, 0, 0, 0, 0, 0, 0]);
  const before = stateHash(s);
  assert.deepEqual(checkMove({ role: 'A', state: s }, 0), { ok: false, code: 'column_full' });
  assert.equal(stateHash(s), before);
  const ok = checkMove({ role: 'A', state: s }, 1);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.row, 6);
    assert.equal(ok.state.seq, 8);
  }
  assert.equal(stateHash(s), before);
});

test('errorMessage devuelve type, code y texto en español', () => {
  const e = errorMessage('rate_limited');
  assert.equal(e.type, 'error');
  assert.equal(e.code, 'rate_limited');
  assert.ok(e.message.length > 0);
});

test('límite de ritmo: 10 pasan y el 11.º falla; la ventana es deslizante', () => {
  let t = 0;
  const rl = new RateLimiter(() => t);
  for (let i = 0; i < RATE_MAX_MESSAGES; i++) assert.equal(rl.allow(), true, 'mensaje ' + (i + 1));
  assert.equal(rl.allow(), false);
  t = 999;
  assert.equal(rl.allow(), false);
  t = 1000;
  assert.equal(rl.allow(), true);
});

test('límite de ritmo: ventana deslizante con mensajes repartidos', () => {
  let t = 0;
  const rl = new RateLimiter(() => t);
  for (let i = 0; i < 5; i++) assert.equal(rl.allow(), true);
  t = 600;
  for (let i = 0; i < 5; i++) assert.equal(rl.allow(), true);
  assert.equal(rl.allow(), false);
  t = 1000; // caducan los 5 de t=0
  for (let i = 0; i < 5; i++) assert.equal(rl.allow(), true);
  assert.equal(rl.allow(), false);
});

test('límite de ritmo: con tiempo real por defecto permite 10 seguidos', () => {
  const rl = new RateLimiter();
  let passed = 0;
  for (let i = 0; i < 10; i++) if (rl.allow()) passed++;
  assert.equal(passed, 10);
});
