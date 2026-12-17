import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropPiece, hashState } from '../server/engine.ts';
import {
  CODE_ALPHABET,
  MAX_SPECTATORS,
  RoomRegistry,
  generateCode,
  playersView,
  spectatorCount,
} from '../server/rooms.ts';

// Initial 8x7 state hash from the oracle (E1-AC-09).
const INITIAL_HASH = '7b96c000e195af763632d8bcc128fcb1dd952b1d3486772427611579b40ee6f7';

test('code alphabet is exactly A-Z and 2-9 (E1-RF-01)', () => {
  assert.equal(CODE_ALPHABET, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789');
  assert.equal(CODE_ALPHABET.length, 34);
});

test('1000 rooms get 1000 distinct codes matching the alphabet (E1-AC-01)', () => {
  const reg = new RoomRegistry();
  const codes = new Set<string>();
  for (let i = 0; i < 1000; i++) {
    const { room } = reg.create('Ana');
    assert.match(room.code, /^[A-Z2-9]{6}$/);
    codes.add(room.code);
  }
  assert.equal(codes.size, 1000);
  assert.equal(reg.size, 1000);
});

test('generateCode retries on collision', () => {
  let calls = 0;
  const code = generateCode((c) => {
    calls++;
    return calls === 1 && c.length === 6;
  });
  assert.equal(calls, 2);
  assert.match(code, /^[A-Z2-9]{6}$/);
});

test('roles by order of entry (E1-AC-02)', () => {
  const reg = new RoomRegistry();
  const { room, member: ana } = reg.create('Ana');
  assert.equal(ana.role, 'R');
  assert.equal(room.state.turn, 'R');
  assert.equal(room.state.seq, 0);

  const b = reg.join(room.code, 'Beto');
  assert.ok(b.ok);
  if (b.ok) assert.equal(b.member.role, 'A');
  const c = reg.join(room.code, 'Cata');
  assert.ok(c.ok);
  if (c.ok) assert.equal(c.member.role, 'spectator');

  assert.deepEqual(playersView(room), [
    { nick: 'Ana', color: 'R', connected: true },
    { nick: 'Beto', color: 'A', connected: true },
  ]);
  assert.equal(spectatorCount(room), 1);
  assert.equal(reg.roleOf(room.code, ana.id), 'R');
});

test('at most 8 spectators; the 9th gets room_full', () => {
  const reg = new RoomRegistry();
  const { room } = reg.create('Ana');
  assert.ok(reg.join(room.code, 'Beto').ok);
  for (let i = 0; i < MAX_SPECTATORS; i++) {
    const r = reg.join(room.code, 'e' + i);
    assert.ok(r.ok, 'spectator ' + (i + 1));
    if (r.ok) assert.equal(r.member.role, 'spectator');
  }
  assert.equal(spectatorCount(room), 8);
  assert.deepEqual(reg.join(room.code, 'extra'), { ok: false, code: 'room_full' });
  assert.equal(spectatorCount(room), 8);
});

test('a spectator leaving frees a slot', () => {
  const reg = new RoomRegistry();
  const { room } = reg.create('Ana');
  reg.join(room.code, 'Beto');
  const ids: number[] = [];
  for (let i = 0; i < MAX_SPECTATORS; i++) {
    const r = reg.join(room.code, 'e' + i);
    if (r.ok) ids.push(r.member.id);
  }
  reg.leave(room.code, ids[0]);
  assert.ok(reg.join(room.code, 'nuevo').ok);
});

test('joining an unknown room gives invalid_message', () => {
  const reg = new RoomRegistry();
  assert.deepEqual(reg.join('ZZZZZZ', 'Ana'), { ok: false, code: 'invalid_message' });
});

test('a player leaving is marked disconnected, then reconnects', () => {
  const reg = new RoomRegistry();
  const { room, member } = reg.create('Ana');
  reg.join(room.code, 'Beto');
  reg.leave(room.code, member.id);
  assert.equal(playersView(room)[0].connected, false);
  reg.reconnect(room.code, member.id);
  assert.equal(playersView(room)[0].connected, true);
});

function finishedRoom(reg: RoomRegistry) {
  const { room, member: ana } = reg.create('Ana');
  const joined = reg.join(room.code, 'Beto');
  assert.ok(joined.ok);
  const beto = joined.ok ? joined.member : ana;
  // E1-TC-01 sequence: R wins vertically.
  for (const col of [3, 4, 3, 4, 3, 4, 3]) {
    const res = dropPiece(room.state, col);
    assert.ok(res.ok);
    if (res.ok) room.state = res.state;
  }
  assert.equal(room.state.status, 'win');
  return { room, ana, beto };
}

test('rematch is rejected while the game is playing', () => {
  const reg = new RoomRegistry();
  const { room, member } = reg.create('Ana');
  reg.join(room.code, 'Beto');
  assert.deepEqual(reg.requestRematch(room.code, member.id), { ok: false, code: 'invalid_message' });
});

test('rematch needs both players, swaps colors, resets state (E1-AC-09)', () => {
  const reg = new RoomRegistry();
  const { room, ana, beto } = finishedRoom(reg);

  const first = reg.requestRematch(room.code, ana.id);
  assert.ok(first.ok);
  if (first.ok) assert.equal(first.started, false);
  assert.equal(room.state.status, 'win');
  // Repeating the same vote does not start the game.
  const again = reg.requestRematch(room.code, ana.id);
  assert.ok(again.ok);
  if (again.ok) assert.equal(again.started, false);

  const second = reg.requestRematch(room.code, beto.id);
  assert.ok(second.ok);
  if (second.ok) {
    assert.equal(second.started, true);
    assert.equal(second.players.length, 2);
  }
  assert.equal(ana.role, 'A');
  assert.equal(beto.role, 'R');
  assert.equal(room.state.seq, 0);
  assert.equal(room.state.status, 'playing');
  assert.equal(room.state.turn, 'R');
  assert.equal(hashState(room.state), INITIAL_HASH);
  assert.equal(room.rematchVotes.size, 0);
  assert.deepEqual(playersView(room).map((p) => p.nick), ['Beto', 'Ana']);
});

test('rematch is allowed after forfeit and draw statuses', () => {
  for (const status of ['forfeit', 'draw'] as const) {
    const reg = new RoomRegistry();
    const { room, member: ana } = reg.create('Ana');
    const b = reg.join(room.code, 'Beto');
    room.state = { ...room.state, status, turn: null };
    assert.ok(b.ok);
    const r1 = reg.requestRematch(room.code, ana.id);
    assert.ok(r1.ok);
    if (b.ok) {
      const r2 = reg.requestRematch(room.code, b.member.id);
      assert.ok(r2.ok);
      if (r2.ok) assert.equal(r2.started, true);
    }
  }
});

test('spectators and unknown rooms cannot request a rematch', () => {
  const reg = new RoomRegistry();
  const { room } = finishedRoom(reg);
  const s = reg.join(room.code, 'Cata');
  assert.ok(s.ok);
  if (s.ok) {
    assert.deepEqual(reg.requestRematch(room.code, s.member.id), { ok: false, code: 'invalid_message' });
  }
  assert.deepEqual(reg.requestRematch('ZZZZZZ', 1), { ok: false, code: 'invalid_message' });
});
