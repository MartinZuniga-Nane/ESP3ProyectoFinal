// Pruebas unitarias de protocolo y límite de tasa: E1-TC-05..07, E1-TC-12, E1-TC-15.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialState, applyMove, stateHash } from '../server/engine.ts';
import type { GameState } from '../server/engine.ts';
import { parseClientMessage, validateMove, isValidNick, errorPayload } from '../server/protocol.ts';
import { RateLimiter } from '../server/ratelimit.ts';

// Hashes del oráculo (embebidos).
const INITIAL_HASH = '7b96c000e195af763632d8bcc128fcb1dd952b1d3486772427611579b40ee6f7';
const TC05_HASH = '411d1a5c6129a9a1055fe827fb1b1ea3123aa0b6a0a7c2d0f9966d4209d54725';
const TC06_HASH = '32e911797691b6bbbd35f25ddbfaa982fe0a32b81420c4e4c3f67ef0630b7f11';

function play(cols: number[]): GameState {
  let s = initialState();
  for (const col of cols) {
    const r = applyMove(s, col);
    assert.equal(r.ok, true);
    if (r.ok) s = r.state;
  }
  return s;
}

test('E1-TC-05 fuera de turno: not_your_turn, estado intacto', () => {
  const s = play([3]);
  const check = validateMove({ state: s, role: 'R' }, 4);
  assert.deepEqual(check, { ok: false, code: 'not_your_turn' });
  assert.equal(s.seq, 1);
  assert.equal(stateHash(s), TC05_HASH);
});

test('E1-TC-06 columna llena', () => {
  const s = play([0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(validateMove({ state: s, role: 'A' }, 0), { ok: false, code: 'column_full' });
  assert.equal(s.seq, 7);
  assert.equal(stateHash(s), TC06_HASH);
});

test('E1-TC-07 columna fuera de rango y no entera', () => {
  const s = initialState();
  assert.deepEqual(validateMove({ state: s, role: 'R' }, 8), { ok: false, code: 'invalid_column' });
  assert.deepEqual(validateMove({ state: s, role: 'R' }, -1), { ok: false, code: 'invalid_column' });
  const p = parseClientMessage(JSON.stringify({ type: 'move', room: 'ABC234', col: 'x' }));
  assert.deepEqual(p, { ok: false, code: 'invalid_message' });
  const f = parseClientMessage(JSON.stringify({ type: 'move', room: 'ABC234', col: 3.5 }));
  assert.deepEqual(f, { ok: false, code: 'invalid_message' });
  assert.equal(s.seq, 0);
  assert.equal(stateHash(s), INITIAL_HASH);
});

test('orden de validación de move', () => {
  const done = play([3, 4, 3, 4, 3, 4, 3]);
  // sala desconocida
  assert.deepEqual(validateMove({ state: null, role: null }, 0), { ok: false, code: 'invalid_message' });
  // espectador antes que partida terminada
  assert.deepEqual(validateMove({ state: done, role: 'spectator' }, 99), { ok: false, code: 'spectator_cannot_move' });
  // partida terminada antes que turno y rango
  assert.deepEqual(validateMove({ state: done, role: 'A' }, 99), { ok: false, code: 'game_over' });
  // turno antes que rango
  assert.deepEqual(validateMove({ state: initialState(), role: 'A' }, 99), { ok: false, code: 'not_your_turn' });
  // jugada válida
  assert.deepEqual(validateMove({ state: initialState(), role: 'R' }, 7), { ok: true });
});

test('JSON no parseable y mensajes mal formados -> invalid_message', () => {
  for (const raw of ['{no json', 'null', '[]', '42', '{}', '{"type":5}', '{"type":"nope"}', '{"type":"join","room":"X"}', '{"type":"resume","room":"X"}', '{"type":"rematch"}']) {
    assert.deepEqual(parseClientMessage(raw), { ok: false, code: 'invalid_message' }, raw);
  }
});

test('mensajes válidos se parsean', () => {
  assert.deepEqual(parseClientMessage('{"type":"create","nick":"Ana"}'), { ok: true, msg: { type: 'create', nick: 'Ana' } });
  assert.deepEqual(parseClientMessage('{"type":"join","room":"K7M2QX","nick":"Luis"}'), { ok: true, msg: { type: 'join', room: 'K7M2QX', nick: 'Luis' } });
  assert.deepEqual(parseClientMessage('{"type":"move","room":"K7M2QX","col":0}'), { ok: true, msg: { type: 'move', room: 'K7M2QX', col: 0 } });
  assert.deepEqual(parseClientMessage('{"type":"resume","room":"K7M2QX","token":"ab"}'), { ok: true, msg: { type: 'resume', room: 'K7M2QX', token: 'ab' } });
  assert.deepEqual(parseClientMessage('{"type":"rematch","room":"K7M2QX"}'), { ok: true, msg: { type: 'rematch', room: 'K7M2QX' } });
});

test('__clock solo con TEST_HOOKS', () => {
  const raw = '{"type":"__clock","advance_ms":30000}';
  assert.deepEqual(parseClientMessage(raw), { ok: false, code: 'invalid_message' });
  assert.deepEqual(parseClientMessage(raw, { testHooks: true }), { ok: true, msg: { type: '__clock', advance_ms: 30000 } });
});

test('E1-TC-12 apodos: 28 caracteres rechazado, HTML corto aceptado', () => {
  const xss = '<img src=x onerror=alert(1)>';
  assert.equal([...xss].length, 28);
  assert.equal(isValidNick(xss), false);
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: 'create', nick: xss })), { ok: false, code: 'nick_invalid' });
  assert.deepEqual(parseClientMessage(JSON.stringify({ type: 'join', room: 'K7M2QX', nick: xss })), { ok: false, code: 'nick_invalid' });
  assert.equal(isValidNick('<b>x</b>'), true);
  assert.equal(parseClientMessage(JSON.stringify({ type: 'create', nick: '<b>x</b>' })).ok, true);
});

test('límites del apodo', () => {
  assert.equal(isValidNick(''), false);
  assert.equal(isValidNick('a'), true);
  assert.equal(isValidNick('a'.repeat(16)), true);
  assert.equal(isValidNick('a'.repeat(17)), false);
  // puntos de código, no unidades UTF-16
  assert.equal(isValidNick('😀'.repeat(16)), true);
  assert.equal(isValidNick('😀'.repeat(17)), false);
  assert.deepEqual(parseClientMessage('{"type":"create","nick":7}'), { ok: false, code: 'invalid_message' });
});

test('errorPayload', () => {
  const e = errorPayload('rate_limited');
  assert.equal(e.type, 'error');
  assert.equal(e.code, 'rate_limited');
  assert.equal(typeof e.message, 'string');
});

test('E1-TC-15 límite de tasa: 10 por ventana deslizante de 1000 ms', () => {
  let t = 0;
  const rl = new RateLimiter(() => t);
  for (let i = 0; i < 10; i++) assert.equal(rl.allow(), true, 'mensaje ' + (i + 1));
  assert.equal(rl.allow(), false); // 11.º
  t = 999;
  assert.equal(rl.allow(), false);
  t = 1000; // los de t=0 salen de la ventana
  assert.equal(rl.allow(), true);
});

test('ventana deslizante: mensajes escalonados', () => {
  let t = 0;
  const rl = new RateLimiter(() => t);
  for (let i = 0; i < 5; i++) assert.equal(rl.allow(), true);
  t = 500;
  for (let i = 0; i < 5; i++) assert.equal(rl.allow(), true);
  assert.equal(rl.allow(), false);
  t = 1000; // salen los 5 de t=0
  for (let i = 0; i < 5; i++) assert.equal(rl.allow(), true);
  assert.equal(rl.allow(), false);
  t = 1500; // salen los 5 de t=500
  assert.equal(rl.allow(), true);
});
