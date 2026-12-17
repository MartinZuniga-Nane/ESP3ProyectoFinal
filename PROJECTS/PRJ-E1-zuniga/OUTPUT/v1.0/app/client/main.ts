// Cliente (E1-RF-02, E1-RF-08, E1-RF-09, E1-RF-10, E1-RF-12): une lobby, sala, red y tablero.
// Solo presenta el state autoritativo del servidor; ninguna regla de juego se calcula aquí.
// Todo texto que viene del servidor o del usuario (apodos incluidos) se escribe con textContent.
import { createBoardView } from './board.ts';
import { createNet, loadSession } from './net.ts';
import { COLOR_NAME, createStore, isMyTurn, myRole, playerOf, reconnectRemainingMs } from './state.ts';
import type { Color, ErrorMessage, LogEntry, SessionMessage, Snapshot, StateMessage } from './state.ts';

// E1-RF-12: límites del apodo. Decide el servidor (nick_invalid); aquí solo alimentan el contador.
const NICK_MIN = 1;
const NICK_MAX = 16;
// E1-RF-01: longitud del código de sala (no es una dimensión del tablero) y su alfabeto A–Z, 2–9.
const CODE_LENGTH = 6;
const NOT_IN_ALPHABET = /[^A-Z2-9]/g;
const TOAST_MS = 2800;
const COUNTDOWN_TICK_MS = 250;
const COLORS: readonly Color[] = ['R', 'A'];
const DIGIT_KEY = /^[1-9]$/;

// game_ui (Motion): ante estos errores, además del aviso, el tablero tiembla.
const MOVE_ERRORS: ReadonlySet<string> = new Set([
  'not_your_turn',
  'column_full',
  'invalid_column',
  'game_over',
  'spectator_cannot_move',
]);

// Mensajes humanos en castellano por código de error (product_contract).
const ERROR_TEXT: Readonly<Record<string, string>> = {
  not_your_turn: 'Todavía no es tu turno.',
  column_full: 'Esa columna está llena: elige otra.',
  invalid_column: 'Esa columna no existe en el tablero.',
  game_over: 'La partida ya terminó.',
  spectator_cannot_move: 'Estás como espectador: no puedes mover fichas.',
  room_full: 'La sala está llena.',
  nick_invalid: 'El apodo debe tener entre ' + NICK_MIN + ' y ' + NICK_MAX + ' caracteres.',
  invalid_message: 'No se pudo procesar la petición. ¿El código de sala es correcto?',
  rate_limited: 'Vas demasiado rápido: espera un momento.',
};

// --- Referencias al DOM de index.html ---

function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const node = document.getElementById(id);
  if (!(node instanceof type)) throw new Error('Falta el elemento #' + id);
  return node;
}

function part(root: HTMLElement, selector: string): HTMLElement {
  const node = root.querySelector<HTMLElement>(selector);
  if (node === null) throw new Error('Falta ' + selector);
  return node;
}

const ui = {
  lobby: byId('lobby', HTMLElement),
  form: byId('lobby-form', HTMLFormElement),
  nick: byId('nick', HTMLInputElement),
  nickCounter: byId('nick-counter', HTMLElement),
  nickError: byId('nick-error', HTMLElement),
  create: byId('create', HTMLButtonElement),
  joinCode: byId('join-code', HTMLInputElement),
  join: byId('join', HTMLButtonElement),
  joinHint: byId('join-hint', HTMLElement),
  room: byId('room', HTMLElement),
  roomCode: byId('room-code', HTMLElement),
  copyCode: byId('copy-code', HTMLButtonElement),
  spectators: byId('spectators', HTMLElement),
  leave: byId('leave', HTMLButtonElement),
  playerR: byId('player-R', HTMLElement),
  playerA: byId('player-A', HTMLElement),
  board: byId('board', HTMLElement),
  columns: byId('columns', HTMLElement),
  status: byId('status', HTMLElement),
  eventLog: byId('event-log', HTMLOListElement),
  overlay: byId('result-overlay', HTMLElement),
  resultTitle: byId('result-title', HTMLElement),
  resultDetail: byId('result-detail', HTMLElement),
  rematchAccepted: byId('rematch-accepted', HTMLUListElement),
  rematch: byId('rematch', HTMLButtonElement),
  overlayClose: byId('overlay-close', HTMLButtonElement),
  reconnectToast: byId('reconnect-toast', HTMLElement),
  reconnectCountdown: byId('reconnect-countdown', HTMLElement),
  errorToast: byId('error-toast', HTMLElement),
};

const cards: Readonly<Record<Color, HTMLElement>> = { R: ui.playerR, A: ui.playerA };

// Elementos auxiliares creados aquí: rol propio en la cabecera y botón para reabrir el resultado.
const roleChip = document.createElement('span');
roleChip.className = 'role-chip';
ui.leave.before(roleChip);

const showResult = document.createElement('button');
showResult.type = 'button';
showResult.className = 'btn show-result';
showResult.textContent = 'Ver resultado y revancha';
showResult.hidden = true;
ui.status.after(showResult);

// --- Store, red y tablero ---

const store = createStore();
const net = createNet(store);
const board = createBoardView({ board: ui.board, columns: ui.columns }, (col) => {
  net.move(col);
});

// --- Textos (solo presentación del state recibido) ---

function nickLength(value: string): number {
  return [...value].length;
}

// Color y apodo: 'Rojo (Ana)'. El apodo se concatena como texto plano.
function who(state: StateMessage, color: Color): string {
  const player = playerOf(state, color);
  return player === undefined ? COLOR_NAME[color] : COLOR_NAME[color] + ' (' + player.nick + ')';
}

function spectatorsText(count: number): string {
  return count === 1 ? '1 espectador' : count + ' espectadores';
}

function roleText(session: SessionMessage): string {
  return session.role === 'spectator' ? 'Eres espectador' : 'Juegas con ' + COLOR_NAME[session.role];
}

// E1-RF-10: status nombra el color en turno o el resultado (win, draw, forfeit).
function statusText(snap: Snapshot, state: StateMessage): string {
  switch (state.status) {
    case 'playing': {
      if (state.turn === null) return 'Partida en juego';
      const turn = isMyTurn(snap) ? 'Tu turno · juegas con ' + COLOR_NAME[state.turn] : 'Turno de ' + who(state, state.turn);
      return state.players.length < 2 ? turn + ' · esperando rival: comparte el código' : turn;
    }
    case 'win':
      return state.winner === null ? 'Partida terminada' : 'Gana ' + who(state, state.winner) + ' con cuatro en línea';
    case 'draw':
      return 'Empate: tablero lleno sin cuatro en línea';
    case 'forfeit':
      return state.winner === null ? 'Partida terminada por abandono' : 'Gana ' + who(state, state.winner) + ' por abandono del rival';
  }
}

function resultTitle(state: StateMessage): string {
  if (state.status === 'draw') return 'Empate';
  if (state.winner === null) return 'Partida terminada';
  return '¡Gana ' + COLOR_NAME[state.winner] + '!';
}

function resultDetail(state: StateMessage, session: SessionMessage): string {
  let base: string;
  if (state.status === 'draw') base = 'El tablero se llenó sin cuatro en línea.';
  else if (state.winner === null) base = 'La partida ha terminado.';
  else if (state.status === 'forfeit') base = who(state, state.winner) + ' gana: el rival no volvió a tiempo.';
  else base = who(state, state.winner) + ' conecta cuatro en línea.';
  // E1-RF-09: en la revancha se intercambian los colores.
  const swap = ' En la revancha se intercambian los colores: quien jugó con Amarillo pasa a Rojo y empieza.';
  const spectator = session.role === 'spectator' ? ' Solo los jugadores pueden pedir la revancha.' : '';
  return base + swap + spectator;
}

// --- Avisos ---

let toastTimer: number | null = null;

function showToast(text: string, kind: 'error' | 'info' = 'error'): void {
  ui.errorToast.textContent = text;
  ui.errorToast.dataset.kind = kind;
  ui.errorToast.hidden = false;
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    ui.errorToast.hidden = true;
    toastTimer = null;
  }, TOAST_MS);
}

function clearNickError(): void {
  ui.nickError.hidden = true;
  ui.nickError.textContent = '';
  ui.nick.removeAttribute('aria-invalid');
}

// E1-RF-04 / E1-RF-12: el error del servidor se muestra; el estado no cambia.
function handleError(error: ErrorMessage, snap: Snapshot): void {
  const text = ERROR_TEXT[error.code] ?? (error.message !== '' ? error.message : 'Error del servidor: ' + error.code);
  if (error.code === 'nick_invalid' && snap.session === null) {
    ui.nickError.textContent = text;
    ui.nickError.hidden = false;
    ui.nick.setAttribute('aria-invalid', 'true');
    ui.nick.focus();
    return;
  }
  showToast(text);
  if (snap.session !== null && MOVE_ERRORS.has(error.code)) board.shake();
}

// --- Reconexión (E1-RF-08): toast con cuenta atrás de la ventana fijada por la SPEC ---

let countdownTimer: number | null = null;

function tickCountdown(): void {
  const ms = reconnectRemainingMs(store.snapshot(), Date.now());
  ui.reconnectCountdown.textContent = ms > 0 ? Math.ceil(ms / 1000) + ' s' : 'plazo agotado';
}

function renderConnection(snap: Snapshot): void {
  document.body.dataset.connection = snap.connection;
  const reconnecting =
    snap.session !== null && (snap.connection === 'reconnecting' || snap.reconnectDeadline !== null);
  ui.reconnectToast.hidden = !reconnecting;
  if (reconnecting && snap.reconnectDeadline !== null) {
    tickCountdown();
    if (countdownTimer === null) countdownTimer = window.setInterval(tickCountdown, COUNTDOWN_TICK_MS);
    return;
  }
  if (countdownTimer !== null) {
    window.clearInterval(countdownTimer);
    countdownTimer = null;
  }
  ui.reconnectCountdown.textContent = '';
}

// --- Registro compacto: últimos mensajes del servidor, el más reciente primero ---

function renderLog(log: readonly LogEntry[]): void {
  const items = log
    .slice()
    .reverse()
    .map((entry) => {
      const item = document.createElement('li');
      item.dataset.type = entry.type;
      const time = document.createElement('time');
      const at = new Date(entry.at);
      time.dateTime = at.toISOString();
      time.textContent = at.toLocaleTimeString('es', { hour12: false });
      const text = document.createElement('span');
      text.textContent = entry.text;
      item.append(time, text);
      return item;
    });
  ui.eventLog.replaceChildren(...items);
}

// --- Sala ---

// E1-RF-10 / E1-RF-12: apodo (textContent), color, brillo de turno y punto de conexión.
function renderPlayer(color: Color, snap: Snapshot, state: StateMessage | null): void {
  const card = cards[color];
  const player = state === null ? undefined : playerOf(state, color);
  const mine = myRole(snap) === color;
  const finished = state !== null && state.status !== 'playing';
  const active = state !== null && state.status === 'playing' && state.turn === color;
  const winner = finished && state !== null && state.winner === color;
  part(card, '[data-role=nick]').textContent = player === undefined ? 'Esperando…' : player.nick;
  part(card, '.player-color').textContent = COLOR_NAME[color] + (mine ? ' · tú' : '');
  part(card, '[data-role=turn]').textContent = winner ? 'ganador' : mine ? 'tu turno' : 'en turno';
  const connected = player !== undefined && player.connected;
  card.dataset.connected = String(connected);
  card.dataset.empty = String(player === undefined);
  card.classList.toggle('is-turn', active);
  card.classList.toggle('is-winner', winner);
  card.classList.toggle('is-me', mine);
  const conn = part(card, '[data-role=conn]');
  conn.title = player === undefined ? 'Sin jugador' : connected ? 'Conectado' : 'Desconectado';
  const nick = player === undefined ? 'esperando jugador' : player.nick;
  const presence = player === undefined ? '' : connected ? ', conectado' : ', desconectado';
  card.setAttribute(
    'aria-label',
    'Jugador ' + COLOR_NAME[color].toLowerCase() + ': ' + nick + (mine ? ' (tú)' : '') + presence + (active ? ', en turno' : ''),
  );
}

let dismissedKey: string | null = null;
let overlayWasOpen = false;

function resultKey(state: StateMessage): string {
  return state.room + '|' + state.seq + '|' + state.status;
}

// E1-RF-09: quién ha aceptado. El servidor solo confirma la propia petición; la del rival se ve al empezar.
function renderAccepted(snap: Snapshot, state: StateMessage, session: SessionMessage): void {
  const items = COLORS.map((color) => {
    const item = document.createElement('li');
    const mine = session.role === color;
    const accepted = mine && snap.rematchSent;
    item.dataset.accepted = String(accepted);
    const progress = accepted ? 'aceptada ✓' : mine ? 'pendiente: pulsa Revancha' : 'esperando su respuesta';
    item.textContent = who(state, color) + ' · ' + progress;
    return item;
  });
  ui.rematchAccepted.replaceChildren(...items);
}

// game_ui (Layout 3): tarjeta de resultado con revancha; no tapa los seis elementos de la sala.
function renderOverlay(snap: Snapshot, session: SessionMessage, state: StateMessage | null): void {
  if (state === null || state.status === 'playing') {
    dismissedKey = null;
    setOverlay(false, false);
    return;
  }
  const open = dismissedKey !== resultKey(state);
  setOverlay(open, true);
  ui.resultTitle.textContent = resultTitle(state);
  ui.resultTitle.dataset.color = state.winner ?? 'none';
  ui.resultDetail.textContent = resultDetail(state, session);
  renderAccepted(snap, state, session);
  const spectator = session.role === 'spectator';
  ui.rematch.hidden = spectator;
  ui.rematch.disabled = snap.rematchSent;
  ui.rematch.textContent = snap.rematchSent ? 'Revancha pedida' : 'Revancha';
  if (open && !overlayWasOpen && !spectator && !snap.rematchSent) ui.rematch.focus();
  overlayWasOpen = open;
}

function setOverlay(open: boolean, finished: boolean): void {
  ui.overlay.hidden = !open;
  showResult.hidden = !finished || open;
  document.body.classList.toggle('has-overlay', open);
  if (!open) overlayWasOpen = false;
}

function dismissOverlay(): void {
  const state = store.snapshot().state;
  if (state === null) return;
  dismissedKey = resultKey(state);
  render(store.snapshot());
  showResult.focus();
}

let focusBoardPending = false;

function renderRoom(snap: Snapshot, session: SessionMessage): void {
  // E1-RF-10: el código de sala aparece como palabra propia: 'Sala K7M2QX'.
  ui.roomCode.textContent = 'Sala ' + session.room;
  ui.roomCode.dataset.code = session.room;
  roleChip.textContent = roleText(session);
  roleChip.dataset.role = session.role;
  const state = snap.state;
  for (const color of COLORS) renderPlayer(color, snap, state);
  renderOverlay(snap, session, state);
  if (state === null) {
    ui.status.textContent = snap.connection === 'open' ? 'Cargando la partida…' : 'Conectando…';
    delete ui.status.dataset.status;
    delete ui.status.dataset.color;
    return;
  }
  // Ficha fantasma solo en el turno propio; el servidor sigue decidiendo cada jugada.
  board.render(state, { ghost: isMyTurn(snap) ? state.turn : null });
  ui.spectators.textContent = spectatorsText(state.spectators);
  ui.status.textContent = statusText(snap, state);
  ui.status.dataset.status = state.status;
  const shown = state.status === 'playing' ? state.turn : state.winner;
  if (shown === null) delete ui.status.dataset.color;
  else ui.status.dataset.color = shown;
  if (focusBoardPending) {
    focusBoardPending = false;
    const active = document.activeElement;
    if (active === null || active === document.body || ui.lobby.contains(active)) board.focusSelected();
  }
}

let wasInRoom = false;

function render(snap: Snapshot): void {
  const session = snap.session;
  const inRoom = session !== null;
  ui.lobby.hidden = inRoom;
  ui.room.hidden = !inRoom;
  if (inRoom && !wasInRoom) focusBoardPending = true;
  if (!inRoom && wasInRoom) {
    board.clear();
    dismissedKey = null;
    ui.spectators.textContent = spectatorsText(0);
  }
  wasInRoom = inRoom;
  if (session !== null) renderRoom(snap, session);
  else setOverlay(false, false);
  renderConnection(snap);
  renderLog(snap.log);
}

// --- Lobby (game_ui, Layout 1) ---

function updateNickCounter(): void {
  const length = nickLength(ui.nick.value);
  ui.nickCounter.textContent = length + '/' + NICK_MAX;
  ui.nickCounter.classList.toggle('is-over', length > NICK_MAX);
}

function normalizedCode(): string {
  return ui.joinCode.value.toUpperCase().replace(NOT_IN_ALPHABET, '').slice(0, CODE_LENGTH);
}

function createRoom(): void {
  clearNickError();
  net.create(ui.nick.value);
}

function joinRoom(): void {
  clearNickError();
  const code = normalizedCode();
  ui.joinCode.value = code;
  if (code.length !== CODE_LENGTH) {
    ui.joinHint.classList.add('is-error');
    ui.joinCode.setAttribute('aria-invalid', 'true');
    ui.joinCode.focus();
    return;
  }
  net.join(code, ui.nick.value);
}

ui.form.addEventListener('submit', (event) => event.preventDefault());
ui.nick.addEventListener('input', () => {
  updateNickCounter();
  clearNickError();
});
ui.nick.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    createRoom();
  }
});
ui.joinCode.addEventListener('input', () => {
  const code = normalizedCode();
  if (code !== ui.joinCode.value) ui.joinCode.value = code;
  ui.joinHint.classList.remove('is-error');
  ui.joinCode.removeAttribute('aria-invalid');
});
ui.joinCode.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    joinRoom();
  }
});
ui.create.addEventListener('click', createRoom);
ui.join.addEventListener('click', joinRoom);

// --- Sala: botones ---

ui.copyCode.addEventListener('click', () => {
  const session = store.snapshot().session;
  if (session === null) return;
  const code = session.room;
  const fail = (): void => showToast('Copia el código a mano: ' + code, 'info');
  if (!('clipboard' in navigator)) return fail();
  navigator.clipboard.writeText(code).then(() => showToast('Código ' + code + ' copiado', 'info'), fail);
});
ui.leave.addEventListener('click', () => net.leave());
ui.rematch.addEventListener('click', () => {
  net.rematch();
});
ui.overlayClose.addEventListener('click', dismissOverlay);
showResult.addEventListener('click', () => {
  dismissedKey = null;
  render(store.snapshot());
  if (!ui.rematch.hidden && !ui.rematch.disabled) ui.rematch.focus();
  else ui.overlayClose.focus();
});

// --- Teclado (game_ui): ←/→ selecciona, Enter/Espacio suelta, dígitos saltan a una columna ---

function onKeydown(event: KeyboardEvent): void {
  if (ui.room.hidden || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
    return;
  }
  if (event.key === 'Escape' && !ui.overlay.hidden) {
    event.preventDefault();
    dismissOverlay();
    return;
  }
  const cols = board.columnCount();
  if (cols === 0) return;
  const current = board.selected();
  let next: number | null = null;
  switch (event.key) {
    case 'ArrowLeft':
      next = current - 1;
      break;
    case 'ArrowRight':
      next = current + 1;
      break;
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = cols - 1;
      break;
    case 'Enter':
    case ' ':
      // Un botón enfocado (también el de columna) se activa de forma nativa con click.
      if (target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement) return;
      event.preventDefault();
      board.dropSelected();
      return;
    default:
      if (DIGIT_KEY.test(event.key)) {
        const col = Number(event.key) - 1;
        if (col < cols) next = col;
      }
  }
  if (next === null) return;
  event.preventDefault();
  board.select(next, true);
}

document.addEventListener('keydown', onKeydown);

// --- Arranque ---

store.subscribe((snap, event) => {
  if (event.kind === 'error') handleError(event.error, snap);
  else if (event.kind === 'expired') {
    showToast('No se pudo recuperar la partida: el plazo de reconexión terminó o la sala ya no existe.');
  } else if (event.kind === 'session') clearNickError();
  render(snap);
});

const saved = loadSession();
if (saved !== null && ui.nick.value === '') ui.nick.value = saved.nick;
updateNickCounter();
render(store.snapshot());
net.start();
