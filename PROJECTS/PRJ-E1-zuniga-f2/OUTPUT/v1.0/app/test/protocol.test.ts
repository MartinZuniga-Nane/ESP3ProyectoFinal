// Pruebas de protocolo, apodo y limite de tasa (E1-RF-04, E1-RF-12, E1-RNF-02).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS } from '../server/engine.ts';
import { errorPayload, isValidNick, parseMessage, validateMove } from '../server/protocol.ts';
import { RateLimiter } from '../server/ratelimit.ts';

const HTML_28 = '<img src=x onerror=alert(1)>';

function parse(obj: unknown, hooks = false) {
  return parseMessage(JSON.stringify(obj), hooks);
}

test('apodo de 16 caracteres se acepta', () => {
  const nick = 'abcdefghijklmnop';
  assert.equal([...nick].length, 16);
  assert.equal(isValidNick(nick), true);
  assert.deepEqual(parse({ type: 'create', nick }), { ok: true, msg: { type: 'create', nick } });
});

test('apodo de 17 caracteres da nick_invalid', () => {
  const r = parse({ type: 'create', nick: 'abcdefghijklmnopq' });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, 'nick_invalid');
});

test('apodo HTML de 28 caracteres da nick_invalid (D-09)', () => {
  assert.equal([...HTML_28].length, 28);
  const r = parse({ type: 'join', room: 'ABC234', nick: HTML_28 });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, 'nick_invalid');
});

test('apodo HTML de 16 caracteres o menos se acepta como dato', () => {
  const r = parse({ type: 'create', nick: '<b>hola</b>' });
  assert.equal(r.ok, true);
});

test('apodo vacio es nick_invalid y no-string es invalid_message', () => {
  const e = parse({ type: 'create', nick: '' });
  assert.equal(e.ok, false);
  if (!e.ok) assert.equal(e.code, 'nick_invalid');
  const n = parse({ type: 'create', nick: 5 });
  assert.equal(n.ok, false);
  if (!n.ok) assert.equal(n.code, 'invalid_message');
});

test('el limite del apodo cuenta caracteres, no unidades UTF-16', () => {
  const emojis16 = '\u{1F600}'.repeat(16);
  assert.equal(emojis16.length, 32);
  assert.equal(isValidNick(emojis16), true);
  assert.equal(isValidNick('\u{1F600}'.repeat(17)), false);
});

test('JSON no parseable o no objeto da invalid_message', () => {
  for (const raw of ['{no json', '', '[]', 'null', '42', '"x"']) {
    const r = parseMessage(raw, false);
    assert.equal(r.ok, false, raw);
    if (!r.ok) assert.equal(r.code, 'invalid_message');
  }
  const bin = parseMessage(123, false);
  assert.equal(bin.ok, false);
});

test('tipo desconocido o campos faltantes dan invalid_message', () => {
  for (const o of [{ type: 'nope' }, { type: 'join', nick: 'a' }, { type: 'resume', room: 'X' }, { type: 'rematch' }, {}]) {
    const r = parse(o);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.code, 'invalid_message');
  }
});

test('formas validas de join, resume y rematch', () => {
  assert.deepEqual(parse({ type: 'join', room: 'ABC234', nick: 'Beto' }), {
    ok: true, msg: { type: 'join', room: 'ABC234', nick: 'Beto' },
  });
  assert.deepEqual(parse({ type: 'resume', room: 'ABC234', token: 'ab' }), {
    ok: true, msg: { type: 'resume', room: 'ABC234', token: 'ab' },
  });
  assert.deepEqual(parse({ type: 'rematch', room: 'ABC234' }), {
    ok: true, msg: { type: 'rematch', room: 'ABC234' },
  });
});

test('move: col no entera es invalid_message', () => {
  for (const col of ['x', 1.5, null, undefined, true, [1]]) {
    const r = parse({ type: 'move', room: 'ABC234', col });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.code, 'invalid_message');
  }
  assert.deepEqual(parse({ type: 'move', room: 'ABC234', col: 3 }), {
    ok: true, msg: { type: 'move', room: 'ABC234', col: 3 },
  });
});

test('__clock solo con TEST_HOOKS', () => {
  const off = parse({ type: '__clock', advance_ms: 1000 }, false);
  assert.equal(off.ok, false);
  if (!off.ok) assert.equal(off.code, 'invalid_message');
  assert.deepEqual(parse({ type: '__clock', advance_ms: 1000 }, true), {
    ok: true, msg: { type: '__clock', advance_ms: 1000 },
  });
  const bad = parse({ type: '__clock', advance_ms: 'x' }, true);
  assert.equal(bad.ok, false);
});

const EMPTY_BOARD = ['.......', '.......', '.......', '.......', '.......', '.......'];
const playing = { board: EMPTY_BOARD, status: 'playing' as const, turn: 'R' as const };

test('validateMove: col fuera de 0..COLS-1 es invalid_column', () => {
  assert.equal(validateMove(playing, 'R', -1), 'invalid_column');
  assert.equal(validateMove(playing, 'R', COLS), 'invalid_column');
  assert.equal(validateMove(playing, 'R', 0), null);
  assert.equal(validateMove(playing, 'R', COLS - 1), null);
});

test('validateMove: columna llena es column_full', () => {
  const full = { ...playing, board: ['R......', 'A......', 'R......', 'A......', 'R......', 'A......'] };
  assert.equal(validateMove(full, 'R', 0), 'column_full');
  assert.equal(validateMove(full, 'R', 1), null);
});

test('validateMove: orden de errores del contrato', () => {
  // col no entera antes que todo, incluso sala desconocida.
  assert.equal(validateMove(undefined, 'R', 'x'), 'invalid_message');
  // sala desconocida antes que espectador.
  assert.equal(validateMove(undefined, 'spectator', 1), 'invalid_message');
  // espectador antes que game_over.
  const over = { ...playing, status: 'win' as const, turn: null };
  assert.equal(validateMove(over, 'spectator', 1), 'spectator_cannot_move');
  // game_over antes que not_your_turn.
  assert.equal(validateMove(over, 'A', 1), 'game_over');
  // not_your_turn antes que invalid_column.
  assert.equal(validateMove(playing, 'A', 99), 'not_your_turn');
  // invalid_column antes que column_full.
  assert.equal(validateMove(playing, 'R', 99), 'invalid_column');
});

test('errorPayload tiene tipo, codigo y mensaje', () => {
  const p = errorPayload('rate_limited');
  assert.equal(p.type, 'error');
  assert.equal(p.code, 'rate_limited');
  assert.ok(p.message.length > 0);
});

test('rate limit: el mensaje 11 dentro de la ventana es rechazado', () => {
  let t = 0;
  const rl = new RateLimiter(() => t);
  for (let i = 1; i <= 10; i++) {
    t = i * 50;
    assert.equal(rl.allow(), true, 'mensaje ' + i);
  }
  t = 600;
  assert.equal(rl.allow(), false);
  t = 999;
  assert.equal(rl.allow(), false);
});

test('rate limit: la ventana desliza y libera cupo', () => {
  let t = 0;
  const rl = new RateLimiter(() => t);
  for (let i = 0; i < 10; i++) assert.equal(rl.allow(), true);
  assert.equal(rl.allow(), false);
  t = 999;
  assert.equal(rl.allow(), false);
  t = 1000;
  assert.equal(rl.allow(), true);
});

test('rate limit con performance.now real: 10 pasan y el 11 no', () => {
  const rl = new RateLimiter();
  const results: boolean[] = [];
  for (let i = 0; i < 11; i++) results.push(rl.allow());
  assert.deepEqual(results.slice(0, 10), new Array(10).fill(true));
  assert.equal(results[10], false);
});
