// E1-RF-08, E1-RF-09, E1-RF-10, E1-RF-12: presentation and interaction.
// The client renders the authoritative state only; user strings are written with textContent.
import { BoardView } from './board.ts';
import { Net } from './net.ts';
import type { ConnStatus } from './net.ts';
import { RECONNECT_WINDOW_MS, Store } from './state.ts';
import type { Color, ErrorMessage, Role, SessionMessage, StateMessage } from './state.ts';

const COLOR_NAME: Record<Color, string> = { R: 'Rojo', A: 'Amarillo' };
const NICK_MAX = 16;
const TOAST_MS = 3500;
const LOG_MAX = 5;

// E1-RF-04: human Spanish messages keyed by server error code.
const ERROR_TEXT: Record<string, string> = {
  not_your_turn: 'No es tu turno.',
  column_full: 'Esa columna está llena.',
  invalid_column: 'Columna fuera del tablero.',
  game_over: 'La partida ya terminó.',
  spectator_cannot_move: 'Los espectadores no pueden jugar.',
  room_full: 'La sala está llena (máximo 8 espectadores).',
  nick_invalid: 'El apodo debe tener entre 1 y 16 caracteres.',
  invalid_message: 'Mensaje inválido.',
  rate_limited: 'Demasiados mensajes: espera un momento.',
};
const MOVE_ERRORS = ['not_your_turn', 'column_full', 'invalid_column', 'game_over', 'spectator_cannot_move'];

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (found === null) throw new Error('missing element #' + id);
  return found as T;
}

const lobbyEl = el<HTMLElement>('lobby');
const roomEl = el<HTMLElement>('room');
const nickInput = el<HTMLInputElement>('nick');
const nickCounter = el<HTMLElement>('nick-counter');
const nickError = el<HTMLElement>('nick-error');
const createBtn = el<HTMLButtonElement>('create');
const joinInput = el<HTMLInputElement>('join-code');
const joinBtn = el<HTMLButtonElement>('join');
const roomCodeEl = el<HTMLElement>('room-code');
const copyBtn = el<HTMLButtonElement>('copy-code');
const spectatorsEl = el<HTMLElement>('spectators');
const boardEl = el<HTMLElement>('board');
const statusEl = el<HTMLElement>('status');
const overlayEl = el<HTMLElement>('overlay');
const overlayTitle = el<HTMLElement>('overlay-title');
const rematchInfo = el<HTMLElement>('rematch-info');
const rematchBtn = el<HTMLButtonElement>('rematch');
const logEl = el<HTMLElement>('event-log');
const reconnectEl = el<HTMLElement>('reconnect');
const toastEl = el<HTMLElement>('toast');

const store = new Store();
const board = new BoardView(boardEl, (col) => {
  net.move(col);
});

let rematchSent = false;
let selfDropAt: number | null = null;
const peerDrops = new Map<Color, { at: number; nick: string }>();
const eventLog: string[] = [];
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function currentRole(): Role | null {
  return store.session === null ? null : store.session.role;
}

function showToast(text: string): void {
  toastEl.textContent = text;
  toastEl.hidden = false;
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
    toastTimer = null;
  }, TOAST_MS);
}

function pushLog(text: string): void {
  eventLog.push(text);
  while (eventLog.length > LOG_MAX) eventLog.shift();
  logEl.replaceChildren();
  for (const entry of eventLog) {
    const li = document.createElement('li');
    li.textContent = entry;
    logEl.appendChild(li);
  }
}

function showRoom(): void {
  lobbyEl.hidden = true;
  roomEl.hidden = false;
}

function showLobby(): void {
  roomEl.hidden = true;
  overlayEl.hidden = true;
  lobbyEl.hidden = false;
}

// E1-RF-08: countdown of the reconnection window (own drop, or the opponent dropping).
function noticeText(): string | null {
  const now = Date.now();
  if (selfDropAt !== null) {
    const left = Math.max(0, Math.ceil((RECONNECT_WINDOW_MS - (now - selfDropAt)) / 1000));
    return 'Reconectando… ' + left + ' s';
  }
  for (const drop of peerDrops.values()) {
    const left = Math.max(0, Math.ceil((RECONNECT_WINDOW_MS - (now - drop.at)) / 1000));
    return drop.nick + ' se desconectó. Si no vuelve en ' + left + ' s, pierde por abandono.';
  }
  return null;
}

function refreshNotice(): void {
  const text = noticeText();
  if (text === null) {
    if (!reconnectEl.hidden) reconnectEl.hidden = true;
    return;
  }
  if (reconnectEl.textContent !== text) reconnectEl.textContent = text;
  if (reconnectEl.hidden) reconnectEl.hidden = false;
}

function trackPeers(state: StateMessage, role: Role | null): void {
  for (const color of ['R', 'A'] as const) {
    const p = state.players.find((x) => x.color === color);
    const dropped = p !== undefined && !p.connected && state.status === 'playing' && color !== role;
    if (dropped && p !== undefined) {
      if (!peerDrops.has(color)) peerDrops.set(color, { at: Date.now(), nick: p.nick });
    } else {
      peerDrops.delete(color);
    }
  }
  refreshNotice();
}

function renderPlayers(state: StateMessage, role: Role | null): void {
  for (const color of ['R', 'A'] as const) {
    const card = el<HTMLElement>('player-' + color);
    const text = card.querySelector('.player-text');
    const p = state.players.find((x) => x.color === color);
    let label: string;
    if (p === undefined) {
      label = 'Esperando jugador · ' + COLOR_NAME[color];
    } else {
      label = p.nick + ' · ' + COLOR_NAME[color];
      if (role === color) label += ' (tú)';
      if (!p.connected) label += ' (desconectado)';
    }
    if (text !== null) text.textContent = label;
    card.dataset.connected = p !== undefined && p.connected ? 'true' : 'false';
    card.classList.toggle('active', state.status === 'playing' && state.turn === color);
    card.classList.toggle('empty', p === undefined);
  }
}

function nickOf(state: StateMessage, color: Color | null): string {
  if (color === null) return '';
  const p = state.players.find((x) => x.color === color);
  return p === undefined ? '' : p.nick;
}

function statusText(state: StateMessage, role: Role | null): string {
  if (state.status === 'playing') {
    if (state.players.length < 2) return 'Esperando al segundo jugador… comparte el código de sala.';
    if (state.turn === null) return '';
    const name = COLOR_NAME[state.turn];
    if (role === state.turn) return 'Tu turno · ' + name;
    return 'Turno de ' + name + ' (' + nickOf(state, state.turn) + ')';
  }
  if (state.status === 'draw') return 'Empate: el tablero está lleno.';
  if (state.winner === null) return 'Partida terminada.';
  const name = COLOR_NAME[state.winner];
  const who = nickOf(state, state.winner);
  const you = role === state.winner ? ' ¡Eres tú!' : '';
  if (state.status === 'forfeit') return 'Gana ' + name + ' (' + who + ') por abandono.' + you;
  return '¡Gana ' + name + ' (' + who + ')!' + you;
}

function renderOverlay(state: StateMessage, role: Role | null): void {
  if (state.status === 'playing') {
    overlayEl.hidden = true;
    return;
  }
  if (state.status === 'draw') overlayTitle.textContent = 'Empate';
  else if (state.winner === null) overlayTitle.textContent = 'Fin de la partida';
  else if (state.status === 'forfeit') overlayTitle.textContent = 'Abandono: gana ' + COLOR_NAME[state.winner];
  else overlayTitle.textContent = 'Gana ' + COLOR_NAME[state.winner];

  const isPlayer = role === 'R' || role === 'A';
  rematchBtn.hidden = !isPlayer;
  rematchBtn.disabled = rematchSent;
  if (!isPlayer) rematchInfo.textContent = 'Los jugadores pueden pedir la revancha.';
  else if (rematchSent) rematchInfo.textContent = 'Revancha pedida. Esperando al otro jugador…';
  else rematchInfo.textContent = 'Ambos deben aceptar. Los colores se intercambian.';
  overlayEl.hidden = false;
}

function render(): void {
  const state = store.state;
  if (state === null) return;
  const role = currentRole();
  roomCodeEl.textContent = 'Sala ' + state.room;
  spectatorsEl.textContent = String(state.spectators);
  renderPlayers(state, role);
  board.render(state);
  statusEl.textContent = statusText(state, role);
  statusEl.dataset.status = state.status;
  renderOverlay(state, role);
  trackPeers(state, role);
}

function onSession(msg: SessionMessage): void {
  selfDropAt = null;
  rematchSent = false;
  pushLog('sesión: ' + msg.role + ' (' + msg.nick + ')');
  showRoom();
  refreshNotice();
}

function onState(msg: StateMessage): void {
  if (msg.status === 'playing') rematchSent = false;
  pushLog('estado #' + msg.seq + ' ' + msg.status);
  render();
}

function onError(msg: ErrorMessage): void {
  pushLog('error: ' + msg.code);
  const text = ERROR_TEXT[msg.code] ?? (msg.message !== '' ? msg.message : 'Ocurrió un error.');
  if (!lobbyEl.hidden) {
    if (msg.code === 'nick_invalid') nickError.textContent = text;
    else if (msg.code === 'invalid_message') showToast('No se pudo entrar: revisa el código de sala.');
    else showToast(text);
    return;
  }
  showToast(text);
  if (MOVE_ERRORS.includes(msg.code)) board.shake();
}

function onConn(status: ConnStatus): void {
  if (status === 'reconnecting') {
    if (selfDropAt === null) selfDropAt = Date.now();
  } else if (status === 'closed') {
    selfDropAt = null;
  }
  refreshNotice();
}

// E1-RF-08: the saved session could not be resumed (window elapsed or unknown token).
function onResumeFailed(): void {
  selfDropAt = null;
  store.reset();
  showLobby();
  refreshNotice();
  showToast('La sesión expiró. Puedes crear o unirte a otra sala.');
}

const net = new Net(store, { onSession, onState, onError, onConn, onResumeFailed });

// Lobby (E1-RF-12): live counter; the server is the one that validates the nickname.
function updateNickCounter(): void {
  const len = [...nickInput.value].length;
  nickCounter.textContent = len + '/' + NICK_MAX;
  nickError.textContent = len > NICK_MAX ? ERROR_TEXT.nick_invalid : '';
}

nickInput.addEventListener('input', updateNickCounter);
joinInput.addEventListener('input', () => {
  joinInput.value = joinInput.value.toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 6);
});
createBtn.addEventListener('click', () => {
  nickError.textContent = '';
  net.create(nickInput.value);
});
joinBtn.addEventListener('click', () => {
  nickError.textContent = '';
  net.join(joinInput.value, nickInput.value);
});
nickInput.addEventListener('keydown', (ev: KeyboardEvent) => {
  if (ev.key !== 'Enter') return;
  if (joinInput.value !== '') joinBtn.click();
  else createBtn.click();
});
joinInput.addEventListener('keydown', (ev: KeyboardEvent) => {
  if (ev.key === 'Enter') joinBtn.click();
});

// Room actions.
rematchBtn.addEventListener('click', () => {
  if (rematchSent) return;
  rematchSent = true;
  net.rematch();
  render();
});

copyBtn.addEventListener('click', () => {
  const code = store.state !== null ? store.state.room : store.session !== null ? store.session.room : '';
  if (code === '') return;
  navigator.clipboard.writeText(code).then(
    () => showToast('Código copiado.'),
    () => showToast('No se pudo copiar el código.'),
  );
});

// E1-RF-10: full keyboard play. Arrows select a column, Enter or Space drops, digits jump to a column.
document.addEventListener('keydown', (ev: KeyboardEvent) => {
  if (roomEl.hidden || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const target = ev.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
    return;
  }
  if (store.state === null) return;
  const onColumn = target instanceof HTMLElement && target.dataset.col !== undefined;
  if (ev.key === 'ArrowLeft') {
    ev.preventDefault();
    board.moveSelection(-1);
  } else if (ev.key === 'ArrowRight') {
    ev.preventDefault();
    board.moveSelection(1);
  } else if (ev.key === 'Enter' || ev.key === ' ') {
    // A focused column, button or <summary> handles Enter/Space natively.
    if (onColumn || target instanceof HTMLButtonElement || (target instanceof HTMLElement && target.tagName === 'SUMMARY')) {
      return;
    }
    if (!board.hasSelection()) return;
    ev.preventDefault();
    board.pickSelected();
  } else if (/^[1-9]$/.test(ev.key)) {
    const index = Number(ev.key) - 1;
    if (index < board.columnCount()) board.select(index);
  }
});

updateNickCounter();
window.setInterval(refreshNotice, 250);

// E1-RF-08: after a page reload, try to resume the stored session.
if (net.hasSavedSession()) {
  selfDropAt = Date.now();
  refreshNotice();
  net.resumeSaved();
}
