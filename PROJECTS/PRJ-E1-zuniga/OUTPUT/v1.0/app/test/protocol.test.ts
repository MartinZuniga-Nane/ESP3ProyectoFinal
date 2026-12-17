// Pruebas del protocolo (E1-RF-04, E1-RF-12) y del limitador de tasa (E1-RNF-02).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS } from '../server/engine.ts';
import {
  ERROR_CODES,
  ERROR_MESSAGES,
  NICK_MAX_LENGTH,
  errorMessage,
  isParseError,
  nickLength,
  parseMessage,
  validateNick,
} from '../server/protocol.ts';
import type { ParseResult } from '../server/protocol.ts';
import { RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS, createLimiter } from '../server/ratelimit.ts';

const NO_HOOKS = { testHooks: false };
const HOOKS = { testHooks: true };
const INVALID = { error: 'invalid_message' };

function parse(obj: unknown, hooks = NO_HOOKS): ParseResult {
  return parseMessage(JSON.stringify(obj), hooks);
}

// --- Apodos (E1-RF-12, D-03) ---

test('E1-TC-12: el apodo XSS de 28 caracteres → nick_invalid', () => {
  const xss = '<img src=x onerror=alert(1)>';
  assert.equal(nickLength(xss), 28);
  assert.deepEqual(validateNick(xss), { ok: false, code: 'nick_invalid' });
});

test('E1-RF-12: apodo de 17 caracteres → nick_invalid; vacío → nick_invalid', () => {
  assert.deepEqual(validateNick('a'.repeat(NICK_MAX_LENGTH + 1)), { ok: false, code: 'nick_invalid' });
  assert.deepEqual(validateNick(''), { ok: false, code: 'nick_invalid' });
});

test('E1-RF-12: apodo de 16 caracteres con aspecto de HTML se acepta tal cual', () => {
  const htmlish = '<b>hola</b>&amp;';
  assert.equal(nickLength(htmlish), NICK_MAX_LENGTH);
  assert.deepEqual(validateNick(htmlish), { ok: true, nick: htmlish });
});

test('E1-RF-12: un emoji cuenta como 1 carácter', () => {
  const emoji = '😀';
  assert.equal(emoji.length, 2);
  assert.equal(nickLength(emoji), 1);
  assert.equal(validateNick(emoji).ok, true);
  assert.equal(validateNick(emoji.repeat(NICK_MAX_LENGTH)).ok, true);
  assert.equal(validateNick(emoji.repeat(NICK_MAX_LENGTH + 1)).ok, false);
});

test('E1-RF-12: apodo que no es string → nick_invalid', () => {
  for (const value of [null, undefined, 42, ['ana'], { nick: 'ana' }]) {
    assert.deepEqual(validateNick(value), { ok: false, code: 'nick_invalid' });
  }
});

// --- Parseo de mensajes (E1-RF-04, D-04) ---

test('E1-TC-07: col no entera → invalid_message', () => {
  assert.deepEqual(parse({ type: 'move', room: 'ABC234', col: 'x' }), INVALID);
  assert.deepEqual(parse({ type: 'move', room: 'ABC234', col: 1.5 }), INVALID);
  assert.deepEqual(parse({ type: 'move', room: 'ABC234', col: null }), INVALID);
  assert.deepEqual(parse({ type: 'move', room: 'ABC234' }), INVALID);
});

test('E1-TC-07: col fuera de rango supera el parseo (el motor dará invalid_column)', () => {
  for (const col of [COLS, -1]) {
    assert.deepEqual(parse({ type: 'move', room: 'ABC234', col }), { type: 'move', room: 'ABC234', col });
  }
});

test('E1-RF-04: JSON no parseable o que no es objeto → invalid_message', () => {
  for (const text of ['', '{', 'hola', 'null', '[]', '42', JSON.stringify('move')]) {
    assert.deepEqual(parseMessage(text, NO_HOOKS), INVALID, 'texto: ' + text);
  }
});

test('E1-RF-04: type desconocido o campos ausentes/de tipo incorrecto → invalid_message', () => {
  assert.deepEqual(parse({ type: 'admin', cmd: 'ls' }), INVALID);
  assert.deepEqual(parse({ nick: 'ana' }), INVALID);
  assert.deepEqual(parse({ type: 'create' }), INVALID);
  assert.deepEqual(parse({ type: 'create', nick: 5 }), INVALID);
  assert.deepEqual(parse({ type: 'join', nick: 'ana' }), INVALID);
  assert.deepEqual(parse({ type: 'join', room: 7, nick: 'ana' }), INVALID);
  assert.deepEqual(parse({ type: 'resume', room: 'ABC234' }), INVALID);
  assert.deepEqual(parse({ type: 'rematch' }), INVALID);
});

test('E1-RF-04: mensajes válidos se tipan y se descartan los campos extra', () => {
  assert.deepEqual(parse({ type: 'create', nick: 'ana', extra: 1 }), { type: 'create', nick: 'ana' });
  assert.deepEqual(parse({ type: 'join', room: 'ABC234', nick: 'beto' }), {
    type: 'join',
    room: 'ABC234',
    nick: 'beto',
  });
  assert.deepEqual(parse({ type: 'move', room: 'ABC234', col: 0 }), { type: 'move', room: 'ABC234', col: 0 });
  const token = 'f'.repeat(32);
  assert.deepEqual(parse({ type: 'resume', room: 'ABC234', token }), { type: 'resume', room: 'ABC234', token });
  assert.deepEqual(parse({ type: 'rematch', room: 'ABC234' }), { type: 'rematch', room: 'ABC234' });
});

test('E1-RF-08: __clock sin TEST_HOOKS → invalid_message; con hooks se acepta', () => {
  assert.deepEqual(parse({ type: '__clock', advance_ms: 30000 }), INVALID);
  assert.deepEqual(parse({ type: '__clock', advance_ms: 30000 }, HOOKS), { type: '__clock', advance_ms: 30000 });
  assert.deepEqual(parse({ type: '__clock', advance_ms: -1 }, HOOKS), INVALID);
  assert.deepEqual(parse({ type: '__clock', advance_ms: '5' }, HOOKS), INVALID);
});

test('isParseError distingue error de mensaje', () => {
  assert.equal(isParseError(parse({ type: 'create', nick: 'ana' })), false);
  assert.equal(isParseError(parseMessage('{', NO_HOOKS)), true);
});

test('errorMessage construye {type,code,message} en castellano para cada código', () => {
  assert.equal(ERROR_CODES.length, 9);
  for (const code of ERROR_CODES) {
    const msg = errorMessage(code);
    assert.deepEqual(Object.keys(msg), ['type', 'code', 'message']);
    assert.equal(msg.type, 'error');
    assert.equal(msg.code, code);
    assert.equal(msg.message, ERROR_MESSAGES[code]);
    assert.ok(msg.message.length > 0);
  }
});

// --- Limitador de tasa (E1-RNF-02, D-08) ---

test('E1-TC-15: 10 mensajes permitidos y el 11.º denegado (tiempo real)', () => {
  const limiter = createLimiter(RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  const results = Array.from({ length: RATE_LIMIT_MAX + 1 }, () => limiter.allow());
  assert.deepEqual(results.slice(0, RATE_LIMIT_MAX), Array(RATE_LIMIT_MAX).fill(true));
  assert.equal(results[RATE_LIMIT_MAX], false);
});

test('E1-RNF-02: la ventana es deslizante y los rechazos no ocupan hueco', () => {
  let t = 0;
  const limiter = createLimiter(10, 1000, () => t);
  for (let i = 0; i < 5; i++) assert.equal(limiter.allow(), true);
  t = 500;
  for (let i = 0; i < 5; i++) assert.equal(limiter.allow(), true);
  assert.equal(limiter.allow(), false);
  t = 999;
  assert.equal(limiter.allow(), false);
  // A t=1000 salen de la ventana los 5 mensajes de t=0, no más.
  t = 1000;
  for (let i = 0; i < 5; i++) assert.equal(limiter.allow(), true);
  assert.equal(limiter.allow(), false);
  t = 1500;
  assert.equal(limiter.allow(), true);
});

test('E1-RNF-02: cada conexión tiene su propio limitador', () => {
  let t = 0;
  const a = createLimiter(10, 1000, () => t);
  const b = createLimiter(10, 1000, () => t);
  for (let i = 0; i < 10; i++) a.allow();
  assert.equal(a.allow(), false);
  assert.equal(b.allow(), true);
});
