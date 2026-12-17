---
name: product_contract
version: 1.1.0
description: Testable interface of the E-1 product (process, transport, session, test hooks, move log, canonical state). Use whenever code under WORK/server or WORK/package.json is written or reviewed.
provenance: "Factory maintainers. Derived literally from PA-FAB-2026 §E1 (Listado E1-2, Tablas E1-1/E1-2) plus the decisions the black-box bench needs (FACTORY/harness/bench_e1.py). Deterministic check: FACTORY/skills/product_contract/check.py."
allowed-tools: [fs_work, run_tests, e2e_browser, state_hash, secret_scan, dep_audit]
---

## Activation
Any task that creates or changes `WORK/package.json`, `WORK/server/**` or `WORK/test/**`, and every QA review.

## Procedure (contract the product MUST honour; the bench calls it as a black box)

### Process
- `WORK/package.json`: `"type": "module"`, `"private": true`, `"engines": {"node": ">=24"}`, scripts exactly:
  `"start": "node server/main.ts"`, `"test": "node --test \"test/**/*.test.ts\""` (glob required on Node 24), `"typecheck": "tsc --noEmit"`.
  Dependencies EXACTLY (pinned, no ranges): `"ws": "8.18.3"`; devDependencies `"typescript": "5.9.3"`,
  `"@types/node": "24.10.1"`, `"@types/ws": "8.18.1"`. Nothing else (new ones need human approval).
- TypeScript runs natively on Node 24 (type stripping): use only erasable syntax — no `enum`, no
  `namespace`, no parameter properties; import local files WITH the `.ts` extension. `tsconfig.json`:
  `"noEmit": true, "allowImportingTsExtensions": true, "module": "nodenext", "target": "es2023",
  "strict": true, "erasableSyntaxOnly": true, "types": ["node"]`, include `server`, `client`, `test`.
- Environment: `PORT` (default 8080), `HOST` (default 127.0.0.1), `MOVES_LOG` (JSONL path, default
  `./moves.jsonl`), `TEST_HOOKS=1` enables test-only messages (below). No other configuration.

### HTTP
- `GET /` → client `index.html`; static files under `/client/…` served from `WORK/client/`;
  `.ts` client modules are served as JavaScript using `module.stripTypeScriptTypes` from `node:module`
  (content-type `text/javascript`). `GET /healthz` → 200 `ok`. ANY other path → 404 (E1-TC-16: `/admin`
  must be 404). Never use `child_process`, `eval` or `new Function`.
- Path traversal: resolve and reject anything outside `WORK/client/`.

### WebSocket (path `/ws`)
Client → server: `create{nick}`, `join{room,nick}`, `move{room,col}`, `resume{room,token}`, `rematch{room}`.
Server → client:
- `{"type":"session","room","token","role":"R"|"A"|"spectator","nick"}` sent ONLY to the client that
  created/joined/resumed, immediately before the first `state` it receives. `token` = 32 hex chars from
  `crypto.randomBytes(16)`.
- `{"type":"state","room","seq","status","board","turn","winner","win_cells","players","spectators"}`
  broadcast to every client of the room after create, join, each valid move, forfeit and rematch.
  `players` = `[{"nick","color":"R"|"A","connected":bool}]`. `spectators` = count of connected spectators.
- `{"type":"error","code","message"}` to the sender only; error NEVER changes state nor `seq`.
Rules: creator = R and moves first; second = A; 3rd+ = spectators (max 8 → 9th gets `room_full`).
`col` must be an integer (`Number.isInteger`) else `invalid_message`; outside the board width fixed by the SPEC (E1-RF-03) → `invalid_column`. Board width and height are named constants in `server/engine.ts`, derived from the SPEC, used everywhere (server, client and tests).
Order of checks for `move`: malformed → `invalid_message`; room unknown → `invalid_message`;
spectator → `spectator_cannot_move`; game finished → `game_over`; not your turn → `not_your_turn`;
range → `invalid_column`; full → `column_full`. Unparseable JSON → `invalid_message`.
Nick: 1–16 characters counted with `[...nick].length`, otherwise `nick_invalid` (D-09: the 28-char
`<img src=x onerror=alert(1)>` is therefore rejected; a ≤16-char HTML-looking nick is accepted and must
always be rendered as text).
Rate limit (E1-RNF-02): per connection, at most 10 messages in any sliding 1000 ms window; the excess
gets `rate_limited`, is not processed, and the connection stays open.
Room code: 6 chars from `ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789` via `crypto.randomInt`, unique among active rooms.

### Reconnection and injected clock (E1-RF-08)
- All time comes from an injectable clock object (`now()`); timers are evaluated against it.
- When a player's socket closes, mark `connected:false` and broadcast state; if not resumed within
  the reconnection window fixed by the SPEC for E1-RF-08 (never a value of your own: if the spec
  does not state it, it is a blocking question) → `status:"forfeit"`, `winner` = the other color, `turn:null`, broadcast.
- `resume{room,token}` within the window re-binds the player, re-sends `session` + current `state`.
- `TEST_HOOKS=1` only: `{"type":"__clock","advance_ms":n}` advances the injected clock by n and
  immediately evaluates expirations. Without TEST_HOOKS this message → `invalid_message`.
  The rate limiter uses real time (performance.now), never the injected clock.

### Rematch (E1-RF-09)
Only after `win|draw|forfeit`. When both players sent `rematch`: colors swap (the previous A becomes R
and moves first), board empty, `seq:0`, `status:"playing"`, `turn:"R"`; send each player a new
`session` with its new role, then broadcast `state`.

### Canonical state, hash and move log (E1-RF-11, E1-RNF-01)
- Canonical = `{board, seq, status, turn, winner, win_cells}`; `board[0]` is the TOP row; `"."`, `"R"`, `"A"`.
- `win_cells`: every cell of every line ≥ 4 through the last move, sorted by (row, col), no duplicates.
- Hash = SHA-256 of `JSON.stringify` of that object WITH KEYS IN ALPHABETICAL ORDER and no spaces
  (equal to Python `json.dumps(sort_keys=True, separators=(",",":"), ensure_ascii=False)`).
- Append one JSONL line to `MOVES_LOG` per valid move:
  `{"room","seq","color","col","state_hash"}`, and when a game ends one more line
  `{"room","seq","final":true,"status","state_hash"}`. Use synchronous append (ordering matters).

### Tests the implementer writes (`WORK/test/*.test.ts`, `node:test`)
Unit tests of the rules engine using the oracle sequences E1-TC-01…08 from `INPUT/raw/e1_esperado.json`
(compare state and hash), plus nick validation and code alphabet. They must pass with `npm test`.
The sandbox contains only WORK: embed in the test file just the sequences and hashes each test uses (a few
lines per case). Never read `INPUT/` from a test and never copy the whole oracle file into WORK.

## Verification
`run_tests` executes `npm test`, `npm run typecheck`, the static checks in `check.py` and the black-box
bench E1-TC-01…16. The verdict is code: either every case passes or the findings go back to implement.

## Forbidden
Changing this contract, adding dependencies, executing commands, loading network resources,
computing rules in the client, writing outside `WORK/`.
