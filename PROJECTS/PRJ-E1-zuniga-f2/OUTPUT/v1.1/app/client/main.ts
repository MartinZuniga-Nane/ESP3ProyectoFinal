// Presentación e interacción del cliente (E1-RF-10, E1-RF-12, E1-RF-05, E1-RF-08, E1-RF-09).
// Solo pinta el state autoritativo: las reglas viven en el servidor. Los textos de usuario van con textContent.
import { BoardView } from './board.ts';
import { Net } from './net.ts';
import { Store } from './state.ts';
import type { Color, GameStateMsg, ServerMessage, SessionMsg } from './state.ts';

const NICK_MAX = 16;
// Solo para la cuenta atrás visible; el plazo real lo aplica el servidor (E1-RF-08).
const RECONNECT_WINDOW_S = 60;
const LOG_MAX = 5;
const TOAST_MS = 3500;
const COLORS: Color[] = ['R', 'A'];
const COLOR_NAME: Record<Color, string> = { R: 'Rojo', A: 'Amarillo' };

const ERROR_TEXT: Record<string, string> = {
  not_your_turn: 'No es tu turno.',
  column_full: 'Esa columna está llena.',
  invalid_column: 'Columna fuera del tablero.',
  game_over: 'La partida ya terminó.',
  spectator_cannot_move: 'Los espectadores no pueden jugar.',
  room_full: 'La sala está llena (máximo 8 espectadores).',
  nick_invalid: 'El apodo debe tener entre 1 y 16 caracteres.',
  invalid_message: 'Mensaje no válido o sala inexistente.',
  rate_limited: 'Vas demasiado rápido; espera un momento.',
};

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error('Falta el elemento #' + id);
  return e as T;
}

const lobbyEl = byId('lobby');
const roomEl = byId('room');
const nickInput = byId<HTMLInputElement>('nick');
const nickCount = byId('nick-count');
const nickError = byId('nick-error');
const createBtn = byId<HTMLButtonElement>('create');
const joinInput = byId<HTMLInputElement>('join-code');
const joinBtn = byId<HTMLButtonElement>('join');
const roomCodeEl = byId('room-code');
const copyBtn = byId<HTMLButtonElement>('copy-code');
const spectatorsEl = byId('spectators');
const boardEl = byId('board');
const statusEl = byId('status');
const reconnectEl = byId('reconnect');
const reconnectText = byId('reconnect-text');
const reconnectCount = byId('reconnect-count');
const resultEl = byId('result');
const resultTitle = byId('result-title');
const resultDetail = byId('result-detail');
const rematchBtn = byId<HTMLButtonElement>('rematch');
const rematchStatus = byId('rematch-status');
const logEl = byId('event-log');
const toastEl = byId('toast');

const store = new Store();
const board = new BoardView(boardEl, { onDrop: (col: number) => drop(col) });
const net = new Net(store, {
  onMessage: (msg) => onMessage(msg),
  onConnection: (up) => onConnection(up),
  onGiveUp: () => onGiveUp(),
});

let rematchAsked = false;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectTimer: ReturnType<typeof setInterval> | null = null;
let reconnectDeadline = 0;
const eventLog: string[] = [];

// ---------- Avisos ----------

function toast(text: string): void {
  toastEl.textContent = text;
  toastEl.hidden = false;
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
    toastTimer = null;
  }, TOAST_MS);
}

function showError(code: string, fallback: string): void {
  const text = ERROR_TEXT[code] ?? fallback;
  toast(text);
  if (code === 'nick_invalid') {
    nickError.textContent = text;
    nickError.hidden = false;
  }
  if (store.session) board.shake();
}

function describe(msg: ServerMessage): string {
  switch (msg.type) {
    case 'session':
      return 'session: ' + msg.role;
    case 'state':
      return 'state #' + msg.seq + ' ' + msg.status;
    case 'error':
      return 'error: ' + msg.code;
  }
}

function logEvent(msg: ServerMessage): void {
  eventLog.push(describe(msg));
  while (eventLog.length > LOG_MAX) eventLog.shift();
  logEl.replaceChildren(
    ...eventLog.map((t) => {
      const li = document.createElement('li');
      li.textContent = t;
      return li;
    }),
  );
}

// ---------- Red ----------

function onMessage(msg: ServerMessage): void {
  logEvent(msg);
  if (msg.type === 'error') showError(msg.code, msg.message);
}

function drop(col: number): void {
  const s = store.session;
  if (!s) return;
  if (!net.move(s.room, col)) toast('Sin conexión con el servidor.');
}

function stopReconnect(): void {
  if (reconnectTimer !== null) {
    clearInterval(reconnectTimer);
    reconnectTimer = null;
  }
  reconnectEl.hidden = true;
}

function tickReconnect(): void {
  const left = Math.max(0, Math.ceil((reconnectDeadline - Date.now()) / 1000));
  if (left > 0) {
    reconnectText.textContent = 'Reconectando…';
    reconnectCount.textContent = left + ' s';
  } else {
    reconnectText.textContent = 'Se acabó el plazo; sigo intentando reanudar…';
    reconnectCount.textContent = '';
  }
}

function onConnection(up: boolean): void {
  if (up) {
    stopReconnect();
    return;
  }
  if (!store.session || reconnectTimer !== null) return;
  reconnectDeadline = Date.now() + RECONNECT_WINDOW_S * 1000;
  reconnectEl.hidden = false;
  tickReconnect();
  reconnectTimer = setInterval(tickReconnect, 250);
}

function onGiveUp(): void {
  stopReconnect();
  net.leave();
  toast('Se perdió la conexión con la sala.');
}

// ---------- Render ----------

function statusText(s: SessionMsg, st: GameStateMsg): string {
  const nickOf = (c: Color): string => st.players.find((p) => p.color === c)?.nick ?? COLOR_NAME[c];
  switch (st.status) {
    case 'playing': {
      if (st.players.length < 2) return 'Esperando al segundo jugador · mueve Rojo primero';
      if (st.turn === null) return 'Partida en curso';
      if (st.turn === s.role) return 'Tu turno · ' + COLOR_NAME[st.turn];
      return 'Turno de ' + nickOf(st.turn) + ' · ' + COLOR_NAME[st.turn];
    }
    case 'win':
      return st.winner === null ? 'Fin de la partida' : 'Gana ' + COLOR_NAME[st.winner] + ' · ' + nickOf(st.winner);
    case 'draw':
      return 'Empate: el tablero está lleno';
    case 'forfeit': {
      if (st.winner === null) return 'Partida abandonada';
      const loser: Color = st.winner === 'R' ? 'A' : 'R';
      return COLOR_NAME[loser] + ' abandonó · gana ' + COLOR_NAME[st.winner] + ' (' + nickOf(st.winner) + ')';
    }
  }
}

function renderPlayers(s: SessionMsg, st: GameStateMsg | null): void {
  for (const color of COLORS) {
    const card = byId('player-' + color);
    const nickSpan = card.querySelector<HTMLElement>('.player-nick');
    const colorSpan = card.querySelector<HTMLElement>('.player-color');
    const p = st ? st.players.find((x) => x.color === color) : undefined;
    if (nickSpan) nickSpan.textContent = p ? p.nick : 'Esperando…';
    if (colorSpan) colorSpan.textContent = COLOR_NAME[color] + (p && !p.connected ? ' · sin conexión' : '');
    card.dataset.empty = String(!p);
    card.dataset.connected = String(p ? p.connected : false);
    card.dataset.you = String(s.role === color);
    card.dataset.active = String(
      st !== null && st.status === 'playing' && st.players.length === 2 && st.turn === color,
    );
  }
}

function renderResult(s: SessionMsg, st: GameStateMsg): void {
  if (st.status === 'playing') {
    rematchAsked = false;
    resultEl.hidden = true;
    rematchStatus.textContent = '';
    return;
  }
  resultEl.hidden = false;
  const nickOf = (c: Color): string => st.players.find((p) => p.color === c)?.nick ?? COLOR_NAME[c];
  if (st.status === 'draw') {
    resultTitle.textContent = 'Empate';
    resultDetail.textContent = 'Nadie logró cuatro en línea.';
  } else if (st.winner !== null) {
    resultTitle.textContent = 'Gana ' + COLOR_NAME[st.winner];
    resultDetail.textContent =
      st.status === 'forfeit' ? nickOf(st.winner) + ' gana por abandono.' : nickOf(st.winner) + ' hizo cuatro en línea.';
  } else {
    resultTitle.textContent = 'Fin de la partida';
    resultDetail.textContent = '';
  }
  const spectator = s.role === 'spectator';
  rematchBtn.hidden = spectator;
  rematchBtn.disabled = rematchAsked;
  rematchStatus.textContent = spectator
    ? 'Los jugadores pueden pedir revancha.'
    : rematchAsked
      ? 'Esperando al otro jugador… (los colores se intercambian)'
      : 'Deben aceptar los dos jugadores; los colores se intercambian.';
}

function render(): void {
  const s = store.session;
  const st = store.state;
  lobbyEl.hidden = s !== null;
  roomEl.hidden = s === null;
  if (!s) {
    rematchAsked = false;
    stopReconnect();
    return;
  }
  roomCodeEl.textContent = 'Sala ' + s.room;
  spectatorsEl.textContent = String(st ? st.spectators : 0);
  renderPlayers(s, st);
  if (!st) {
    statusEl.textContent = 'Conectando…';
    resultEl.hidden = true;
    return;
  }
  board.render(st);
  statusEl.textContent = statusText(s, st);
  renderResult(s, st);
}

// ---------- Lobby ----------

function updateNickCount(): void {
  const n = [...nickInput.value].length;
  nickCount.textContent = n + '/' + NICK_MAX;
  nickCount.dataset.over = String(n > NICK_MAX);
  if (!nickError.hidden) nickError.hidden = true;
}

function doCreate(): void {
  nickError.hidden = true;
  net.create(nickInput.value);
}

function doJoin(): void {
  nickError.hidden = true;
  net.join(joinInput.value, nickInput.value);
}

nickInput.addEventListener('input', updateNickCount);
nickInput.addEventListener('keydown', (ev: KeyboardEvent) => {
  if (ev.key === 'Enter') doCreate();
});
createBtn.addEventListener('click', doCreate);
joinInput.addEventListener('input', () => {
  joinInput.value = joinInput.value.toUpperCase().replace(/[^A-Z2-9]/g, '');
});
joinInput.addEventListener('keydown', (ev: KeyboardEvent) => {
  if (ev.key === 'Enter') doJoin();
});
joinBtn.addEventListener('click', doJoin);

// ---------- Sala ----------

copyBtn.addEventListener('click', () => {
  const s = store.session;
  if (!s) return;
  const clip = navigator.clipboard;
  if (!clip) {
    toast('No se pudo copiar el código.');
    return;
  }
  clip.writeText(s.room).then(
    () => toast('Código copiado.'),
    () => toast('No se pudo copiar el código.'),
  );
});

rematchBtn.addEventListener('click', () => {
  const s = store.session;
  if (!s) return;
  if (net.rematch(s.room)) {
    rematchAsked = true;
    render();
  } else {
    toast('Sin conexión con el servidor.');
  }
});

// Teclado global de la sala; no interfiere con campos de texto ni con botones ajenos al tablero.
function keyTargetIsBoardOrFree(ev: KeyboardEvent): boolean {
  const t = ev.target;
  if (!(t instanceof HTMLElement)) return true;
  if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return false;
  if (t.tagName === 'BUTTON' && !boardEl.contains(t)) return false;
  return true;
}

document.addEventListener('keydown', (ev: KeyboardEvent) => {
  if (!store.session || roomEl.hidden || !keyTargetIsBoardOrFree(ev)) return;
  if (board.handleKey(ev)) ev.preventDefault();
});

// Evita que Espacio o Enter generen además un clic sobre el botón de columna enfocado.
document.addEventListener('keyup', (ev: KeyboardEvent) => {
  if (!store.session || roomEl.hidden || !keyTargetIsBoardOrFree(ev)) return;
  if ((ev.key === ' ' || ev.key === 'Enter') && ev.target instanceof Node && boardEl.contains(ev.target)) {
    ev.preventDefault();
  }
});

// ---------- Arranque ----------

updateNickCount();
store.subscribe(render);
render();
// Si quedó una sesión guardada (recarga de página), se reanuda con resume.
if (store.session) net.connect();
