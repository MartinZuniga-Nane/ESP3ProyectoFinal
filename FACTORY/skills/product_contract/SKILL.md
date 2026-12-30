---
name: product_contract
version: 2.0.0
description: Testable interface shared by every two-player online board game the factory builds (process, transport, sessions, test hooks, move log, hash). Use whenever code under WORK/server or WORK/package.json is written or reviewed.
provenance: "Factory maintainers. Derived from PA-FAB-2026 §E1 plus the decisions the black-box bench needs (FACTORY/harness/bench_ws.py). Deterministic check: FACTORY/skills/product_contract/check.py."
allowed-tools: [fs_work, run_tests, e2e_browser, state_hash, secret_scan, dep_audit]
---

## Activation
Any task that creates or changes `WORK/package.json`, `WORK/server/**` or `WORK/test/**`, and every QA review.

## Procedure (contract the product MUST honour; the bench calls it as a black box)
This skill holds what is common to every game. What belongs to ONE game comes with the order in `data.contract`
(sections: Colores y turno, Mensajes, Validación de la jugada, Abandono, Revancha, Estado canónico, Registro, Controles,
Aspecto) and is equally mandatory. Never assume a rule, field or board size that the order does not state.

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
  (content-type `text/javascript`). `GET /healthz` → 200 `ok`. ANY other path → 404 (TC-16: `/admin`
  must be 404). Never use `child_process`, `eval` or `new Function`.
- Path traversal: resolve and reject anything outside `WORK/client/`.

### WebSocket (path `/ws`)
Client → server: `create{nick}`, `join{room,nick}`, `move{room,…}` (fields in Mensajes), `resume{room,token}`, `rematch{room}`.
Server → client:
- `{"type":"session","room","token","role":<color>|"spectator","nick"}` sent ONLY to the client that
  created/joined/resumed, immediately before the first `state` it receives. `token` = 32 hex chars from
  `crypto.randomBytes(16)`.
- `{"type":"state","room","seq","status","board","turn","winner",…game fields…,"players","spectators"}` (exact fields in Mensajes)
  broadcast to every client of the room after create, join, each valid move, forfeit and rematch.
  `players` = `[{"nick","color":<color>,"connected":bool}]`. `spectators` = count of connected spectators.
- `{"type":"error","code","message"}` to the sender only; error NEVER changes state nor `seq`.
Rules: the creator takes the first color and moves first; the second to join takes the second color; 3rd+ = spectators (max 8 → 9th gets `room_full`).
Order of checks for `move`: malformed → `invalid_message`; room unknown → `invalid_message`; spectator →
`spectator_cannot_move`; game finished → `game_over`; not your turn → `not_your_turn`; then the game's own checks, in the
order given in Validación de la jugada. Board dimensions are named constants in `server/engine.ts`, derived from the SPEC,
used everywhere (server, client and tests). Unparseable JSON → `invalid_message`.
Nick: 1–16 characters counted with `[...nick].length`, otherwise `nick_invalid` (D-09: the 28-char
`<img src=x onerror=alert(1)>` is therefore rejected; a ≤16-char HTML-looking nick is accepted and must
always be rendered as text).
Rate limit (RNF-02): per connection, at most 10 messages in any sliding 1000 ms window; the excess
gets `rate_limited`, is not processed, and the connection stays open.
Room code: 6 chars from `ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789` via `crypto.randomInt`, unique among active rooms.

### Reconnection and injected clock (RF-08)
- All time comes from an injectable clock object (`now()`); timers are evaluated against it.
- When a player's socket closes, mark `connected:false` and broadcast state; if not resumed within
  the reconnection window fixed by the SPEC for RF-08 (never a value of your own: if the spec
  does not state it, it is a blocking question) → `status:"forfeit"`, `winner` = the other color,
  `turn:null` and the game fields as Abandono says; `board` and `seq` unchanged; broadcast.
- `resume{room,token}` within the window re-binds the player, re-sends `session` + current `state`.
- `TEST_HOOKS=1` only: `{"type":"__clock","advance_ms":n}` advances the injected clock by n and
  immediately evaluates expirations. Without TEST_HOOKS this message → `invalid_message`.
  The rate limiter uses real time (performance.now), never the injected clock.

### Rematch (RF-09)
Only after `win|draw|forfeit`. When both players sent `rematch`: colors swap (the previous second color becomes the first and moves
first), the state goes back to the initial one of the SPEC with `seq:0` and `status:"playing"` (see Revancha); send each player a new
`session` with its new role, then broadcast `state`.

### Canonical state, hash and move log (RF-11, RNF-01)
- The canonical object has exactly the keys listed in Estado canónico, built as described there; `board[0]` is the TOP row.
- Hash = SHA-256 of `JSON.stringify` of that object WITH KEYS IN ALPHABETICAL ORDER, nested objects included, and no spaces
  (equal to Python `json.dumps(sort_keys=True, separators=(",",":"), ensure_ascii=False)`).
- Append one JSONL line to `MOVES_LOG` per valid move:
  the object given in Registro, and when a game ends one more line
  `{"room","seq","final":true,"status","state_hash"}`. Use synchronous append (ordering matters).

### Tests the implementer writes (`WORK/test/*.test.ts`, `node:test`)
Unit tests of the rules engine using the oracle sequences TC-01…08 from `data.oracle`
(compare state and hash), plus nick validation and code alphabet. They must pass with `npm test`.
The sandbox contains only WORK: embed in the test file just the sequences and hashes each test uses (a few
lines per case). Never read `INPUT/` from a test and never copy the whole oracle file into WORK.

## Verification
`run_tests` executes `npm test`, `npm run typecheck`, the static checks in `check.py` and the black-box
bench TC-01…16. The verdict is code: either every case passes or the findings go back to implement.

## Forbidden
Changing this contract or the one of the order, adding dependencies, executing commands, loading network resources,
computing rules in the client, writing outside `WORK/`.
