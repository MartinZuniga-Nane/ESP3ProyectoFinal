---
name: game_ui
description: Visual system and component contract for the web client of any two-player board game. Use when the implementer writes or changes anything under WORK/client/.
version: 2.0.0
allowed-tools: [fs_work, e2e_browser]
provenance: "Author: factory maintainers. Derived from PA-FAB-2026 §E1 (RF-10, RF-12, RNF-03): legible on a projector, colors clearly distinguishable. No third-party assets."
---

# Game UI design system

## Activation
Activate when a task touches `WORK/client/**` or a requirement among RF-10, RF-12, RNF-03.
Controls, pieces and colors of the game come with the order in `data.contract` (sections Controles and Aspecto).

## Hard rules (verified by script, not by taste)
1. **No external network resources** (RNF-03): no CDN, no Google Fonts, no remote images. Fonts are
   the system stack; icons are inline SVG. `FACTORY/skills/game_ui/check.py` fails on any `http(s)://` in client
   HTML/CSS/JS other than `ws://localhost` / relative URLs.
2. **Nicknames are text, never HTML** (RF-12): render with `textContent` only. `innerHTML`,
   `outerHTML`, `insertAdjacentHTML` and `document.write` are forbidden anywhere in the client; the
   check script fails if they appear.
3. **Stable `data-testid`s** (the E2E test drives and asserts them):
   lobby: `nick` (input), `create` (button), `join-code` (input), `join` (button);
   room: `board` (with `data-seq="<seq>"` updated on every state), `status` (turn or result),
   `player-<color>` for each of the two colors, with the letter of the contract (nick + color, nick via textContent), `room-code`, `spectators`;
   `room-code` shows the 6-character code as its own word (e.g. `Sala K7M2QX`), and the six room ids above
   stay visible (not `hidden`, not `display:none`) while in a room;
   plus the move controls and board cells named in Controles. Structure: `client/index.html`, `client/styles/*.css`,
   `client/*.ts` (served as JS by the server via type stripping; import with `.ts` extension).
4. **The client never computes game rules.** It renders the authoritative `state` message only.
   Animations are purely presentational and must not delay applying state.
5. Accessible: color is never the only signal (pieces have an inner glyph ring; status text names
   the color), contrast ≥ 4.5:1 for text, `prefers-reduced-motion` disables animations, full keyboard
   play as described in Controles.

## Visual language
- Theme: "arcade night" — deep navy background with a subtle radial glow, glassy panels.
- Base tokens (CSS custom properties in `client/styles/tokens.css`), plus the board and piece colors given in Aspecto:
  `--bg:#070b18; --panel:rgba(18,26,52,.72); --line:rgba(130,150,210,.16); --text:#eef1ff; --muted:#9aa5cc;
   --ok:#3ee6b0; --danger:#ff6b6b; --radius:18px`.
- Typography: `system-ui` stack; large numerals with `font-variant-numeric: tabular-nums`.
  Board and status readable from the back of a classroom (status ≥ 22px, nicknames ≥ 16px).
- Pieces: radial-gradient discs with a specular highlight. The two colors differ also by an inner ring pattern (solid
  ring vs. dotted ring) for color-blind users. Extra marks as described in Aspecto.

## Layout (single page, no framework required; vanilla TypeScript + Vite allowed)
1. **Lobby**: hero title, nickname input (1–16 chars, live counter, inline `nick_invalid` message),
   "Crear sala" and "Unirse" (6-char code input, uppercase, alphabet A–Z 2–9).
2. **Room**: header with room code chip (copy button) and spectator count; two player cards (nick,
   color swatch, "tu turno" glow on the active one, connection dot); the board centered; a status
   banner below; a compact event log (last 5 server messages) for transparency.
3. **Result overlay**: banner with the winning color (or draw) and what Aspecto adds, "Revancha" button showing who has
   accepted (both must accept; colors swap — RF-09). It must not cover the board or the status.
4. **Reconnect toast**: when disconnected, a countdown of the reconnection window from the SPEC "Reconectando…" using the session
   token (RF-08); on forfeit, a clear result message.

## Motion
- Moves, hover/focus and result: as described in Aspecto, short (≤ 450 ms) and never blocking the next state.
- Errors from the server: a short shake of the board and a
  toast with a human Spanish message keyed by error code.

## Verification
- `FACTORY/skills/game_ui/check.py` (via run_tests) → JSON verdict (no external URLs, no HTML sinks, all test ids).
- E2E asserts the six elements, the counts named by the order and that the XSS nickname renders literally.

## Forbidden
- Any HTML sink for user-provided strings; any remote asset; any rule logic in the client;
  adding dependencies without `new_dependency` approval in the run's approvals record.
