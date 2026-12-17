---
name: game_ui
description: Visual system and component contract for the Cuatro en Línea web client. Use when the implementer writes or changes anything under WORK/client/.
version: 1.1.0
allowed-tools: [fs_work, e2e_browser]
provenance: "Author: factory maintainers. Derived from E1-RF-10, E1-RF-12, E1-RNF-03 and notas_cliente.md (legible on a projector, red/yellow clearly distinguishable). No third-party assets."
---

# Game UI design system

## Activation
Activate when a task touches `WORK/client/**` or a requirement among E1-RF-10, E1-RF-12, E1-RNF-03.

## Hard rules (verified by script, not by taste)
1. **No external network resources** (E1-RNF-03): no CDN, no Google Fonts, no remote images. Fonts are
   the system stack; icons are inline SVG. `FACTORY/skills/game_ui/check.py` fails on any `http(s)://` in client
   HTML/CSS/JS other than `ws://localhost` / relative URLs.
2. **Nicknames are text, never HTML** (E1-RF-12): render with `textContent` only. `innerHTML`,
   `outerHTML`, `insertAdjacentHTML` and `document.write` are forbidden anywhere in the client; the
   check script fails if they appear.
3. **Stable `data-testid`s** (the E2E test drives and asserts them):
   lobby: `nick` (input), `create` (button), `join-code` (input), `join` (button);
   room: `board` (with `data-seq="<seq>"` updated on every state), `status` (turn or result),
   `player-R` / `player-A` (nick + color, nick via textContent), `room-code`, `spectators`;
   `room-code` shows the 6-character code as its own word (e.g. `Sala K7M2QX`), and the six room ids above
   stay visible (not `hidden`, not `display:none`) while in a room;
   one clickable control per column `col-0` … `col-<width-1>` (width and height come from the SPEC, E1-RF-03; never hardcode them); every cell `cell-<row>-<col>` and every winning
   cell carries `data-win="true"`. Structure: `client/index.html`, `client/styles/*.css`,
   `client/*.ts` (served as JS by the server via type stripping; import with `.ts` extension).
4. **The client never computes game rules.** It renders the authoritative `state` message only.
   Animations are purely presentational and must not delay applying state.
5. Accessible: color is never the only signal (pieces have an inner glyph ring; status text names
   the color), contrast ≥ 4.5:1 for text, `prefers-reduced-motion` disables animations, full keyboard
   play (←/→ selects column, Enter/Space drops, digit keys jump to a column).

## Visual language
- Theme: "arcade night" — deep navy background with a subtle radial glow, glassy panels.
- Tokens (CSS custom properties in `client/styles/tokens.css`):
  `--bg:#070b18; --panel:rgba(18,26,52,.72); --line:rgba(130,150,210,.16); --text:#eef1ff;
   --muted:#9aa5cc; --red:#ff4d6d; --red-deep:#c5223f; --yellow:#ffc94d; --yellow-deep:#d49a12;
   --board:#1b3a8c; --board-deep:#10245c; --ok:#3ee6b0; --danger:#ff6b6b; --radius:18px`.
- Typography: `system-ui` stack; large numerals with `font-variant-numeric: tabular-nums`.
  Board and status readable from the back of a classroom (status ≥ 22px, nicknames ≥ 16px).
- Pieces: radial-gradient discs with a specular highlight; red and yellow differ also by an inner
  ring pattern (solid ring vs. dotted ring) for color-blind users.

## Layout (single page, no framework required; vanilla TypeScript + Vite allowed)
1. **Lobby**: hero title, nickname input (1–16 chars, live counter, inline `nick_invalid` message),
   "Crear sala" and "Unirse" (6-char code input, uppercase, alphabet A–Z 2–9).
2. **Room**: header with room code chip (copy button) and spectator count; two player cards (nick,
   color swatch, "tu turno" glow on the active one, connection dot); the board centered; a status
   banner below; a compact event log (last 5 server messages) for transparency.
3. **Result overlay**: winner banner with the color, winning cells pulse, "Revancha" button showing
   who has accepted (both must accept; colors swap — E1-RF-09).
4. **Reconnect toast**: when disconnected, a countdown of the reconnection window from the SPEC "Reconectando…" using the session
   token (E1-RF-08); on forfeit, a clear result message.

## Motion
- Piece drop: CSS transform from above the board to its row with a slight bounce (≈ 420 ms).
- Column hover/focus: ghost piece above the column in the current player's color.
- Win: winning cells pulse + a thin glowing line through them.
- Errors from the server (`not_your_turn`, `column_full`, …): a short shake of the board and a
  toast with a human Spanish message keyed by error code.

## Verification
- `FACTORY/skills/game_ui/check.py` (via run_tests) → JSON verdict (no external URLs, no HTML sinks, all test ids).
- E2E (E1-TC-03, E1-TC-12) asserts the six elements and that the XSS nickname renders literally.

## Forbidden
- Any HTML sink for user-provided strings; any remote asset; any rule logic in the client;
  adding dependencies without `new_dependency` approval in the run's approvals record.
