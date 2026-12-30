// Entry point: wires lobby and room to the store. It paints what the server sends and decides no rules.
// (Ex-E4-RF-10, RF-12)
import { BoardView } from './board.ts';
import { Net } from './net.ts';
import { Store } from './state.ts';
import type { Color, StateMessage } from './state.ts';

const COLORS: Color[] = ['N', 'B'];
const COLOR_NAME: Record<Color, string> = { N: 'Negras', B: 'Blancas' };
const NICK_MAX = 16; // display only: the server is the authority (nick_invalid)
const TOAST_MS = 3500;
const COPY_FEEDBACK_MS = 1500;
const COUNTDOWN_TICK_MS = 250;
const CODE_FILTER = /[^A-Z2-9]/g;

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (el === null) throw new Error('missing element #' + id);
  return el as T;
}

const lobby = byId<HTMLElement>('lobby');
const room = byId<HTMLElement>('room');
const nickInput = byId<HTMLInputElement>('nick');
const nickCounter = byId<HTMLElement>('nick-counter');
const nickError = byId<HTMLElement>('nick-error');
const createBtn = byId<HTMLButtonElement>('create');
const joinCode = byId<HTMLInputElement>('join-code');
const joinBtn = byId<HTMLButtonElement>('join');
const roomCode = byId<HTMLElement>('room-code');
const copyBtn = byId<HTMLButtonElement>('copy-code');
const leaveBtn = byId<HTMLButtonElement>('leave');
const spectatorsEl = byId<HTMLElement>('spectators');
const statusEl = byId<HTMLElement>('status');
const resultEl = byId<HTMLElement>('result');
const resultText = byId<HTMLElement>('result-text');
const rematchBtn = byId<HTMLButtonElement>('rematch');
const rematchInfo = byId<HTMLElement>('rematch-info');
const reconnectEl = byId<HTMLElement>('reconnect');
const eventLog = byId<HTMLElement>('event-log');
const toastEl = byId<HTMLElement>('toast');
const boardEl = byId<HTMLElement>('board');

const store = new Store();
const net = new Net(store);
const board = new BoardView(boardEl, (row, col) => net.move(row, col));

let inRoom = false;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let countdownTimer: ReturnType<typeof setInterval> | null = null;

// ---- view switching ----

function showView(): void {
  lobby.hidden = inRoom;
  room.hidden = !inRoom;
}

// ---- lobby ----

function nickLength(): number {
  return [...nickInput.value].length;
}

function showNickError(text: string | null): void {
  if (text === null) {
    nickError.hidden = true;
    nickError.textContent = '';
    nickInput.removeAttribute('aria-invalid');
  } else {
    nickError.hidden = false;
    nickError.textContent = text;
    nickInput.setAttribute('aria-invalid', 'true');
  }
}

function updateNickCounter(): void {
  const n = nickLength();
  nickCounter.textContent = n + '/' + NICK_MAX;
  if (n > NICK_MAX) showNickError('El apodo debe tener entre 1 y 16 caracteres.');
  else showNickError(null);
}

nickInput.addEventListener('input', updateNickCounter);

joinCode.addEventListener('input', () => {
  joinCode.value = joinCode.value.toUpperCase().replace(CODE_FILTER, '').slice(0, 6);
});

createBtn.addEventListener('click', () => {
  void net.create(nickInput.value);
});

function doJoin(): void {
  void net.join(joinCode.value, nickInput.value);
}

joinBtn.addEventListener('click', doJoin);
joinCode.addEventListener('keydown', (ev: KeyboardEvent) => {
  if (ev.key === 'Enter') doJoin();
});

// ---- room ----

function describe(color: Color): string {
  return COLOR_NAME[color] + ' (' + color + ')';
}

function scoreLine(state: StateMessage): string {
  return COLOR_NAME.N + ' ' + state.scores.N + ' – ' + COLOR_NAME.B + ' ' + state.scores.B;
}

// Text of the status banner: turn, pass notice or final result with the score.
function statusText(state: StateMessage | null): string {
  if (state === null) return 'Conectando…';
  if (state.status === 'win' && state.winner !== null) {
    return 'Ganan las ' + describe(state.winner) + ' · Marcador final: ' + scoreLine(state);
  }
  if (state.status === 'draw') return 'Empate · Marcador final: ' + scoreLine(state);
  if (state.status === 'forfeit' && state.winner !== null) {
    return 'Abandono: ganan las ' + describe(state.winner) + ' · Marcador final: ' + scoreLine(state);
  }
  if (state.status !== 'playing') return 'Partida terminada · Marcador final: ' + scoreLine(state);
  if (state.players.length < 2) return 'Esperando al segundo jugador… Comparte el código de sala.';
  const turn = state.turn;
  if (turn === null) return '';
  let text = 'Turno de las ' + describe(turn);
  if (store.session !== null && store.session.role === turn) text = 'Tu turno · ' + text;
  if (state.passed !== null) {
    text = 'Las ' + describe(state.passed) + ' no tenían jugada: vuelven a jugar las ' + describe(turn) + '. ' + text;
  }
  return text;
}

function renderPlayers(state: StateMessage | null): void {
  const role = store.session !== null ? store.session.role : null;
  for (const color of COLORS) {
    const card = byId<HTMLElement>('player-' + color);
    const label = card.querySelector<HTMLElement>('.player-label');
    const player = state !== null ? state.players.find((p) => p.color === color) : undefined;
    if (label !== null) {
      if (player === undefined) {
        label.textContent = 'Esperando jugador (' + COLOR_NAME[color] + ')';
      } else {
        // Nicknames are text only (textContent), never HTML.
        let text = player.nick + ' · ' + describe(color);
        if (role === color) text += ' · tú';
        if (!player.connected) text += ' · desconectado';
        label.textContent = text;
      }
    }
    card.dataset.connected = player !== undefined ? String(player.connected) : 'false';
    card.classList.toggle('empty', player === undefined);
    card.classList.toggle('active', state !== null && state.status === 'playing' && state.turn === color);
  }
}

function renderResult(): void {
  const state = store.state;
  const finished = state !== null && state.status !== 'playing';
  resultEl.hidden = !finished;
  if (!finished) return;
  resultText.textContent = statusText(state);
  const spectator = store.session !== null && store.session.role === 'spectator';
  rematchBtn.disabled = spectator || store.rematchSent;
  if (spectator) rematchInfo.textContent = 'Los espectadores no pueden pedir revancha.';
  else if (store.rematchSent) rematchInfo.textContent = 'Aceptaste la revancha. Esperando al otro jugador…';
  else rematchInfo.textContent = 'Ambos jugadores deben aceptar; los colores se intercambian.';
}

function renderLog(): void {
  const items = store.log.map((line) => {
    const li = document.createElement('li');
    li.textContent = line;
    return li;
  });
  eventLog.replaceChildren(...items);
}

function renderRoom(): void {
  const state = store.state;
  const code = state !== null ? state.room : store.session !== null ? store.session.room : '------';
  roomCode.textContent = 'Sala ' + code;
  spectatorsEl.textContent = String(state !== null ? state.spectators : 0);
  statusEl.textContent = statusText(state);
  statusEl.dataset.status = state !== null ? state.status : '';
  renderPlayers(state);
  if (state !== null) board.render(state);
  renderResult();
  renderLog();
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

// ---- reconnection notice ----

function updateCountdown(): void {
  const deadline = store.reconnectDeadline;
  if (deadline === null) return;
  const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  reconnectEl.textContent = 'Reconectando… ' + remaining + ' s';
  reconnectEl.hidden = false;
}

function stopCountdown(): void {
  if (countdownTimer !== null) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function renderConnection(): void {
  if (store.connection === 'reconnecting' && store.reconnectDeadline !== null) {
    updateCountdown();
    if (countdownTimer === null) countdownTimer = setInterval(updateCountdown, COUNTDOWN_TICK_MS);
    return;
  }
  stopCountdown();
  if (store.connection === 'closed' && inRoom && store.state !== null && store.state.status === 'playing') {
    reconnectEl.textContent = 'Sin conexión con el servidor.';
    reconnectEl.hidden = false;
  } else {
    reconnectEl.hidden = true;
  }
}

function handleConnection(): void {
  const gone = store.connection === 'idle' || (store.connection === 'closed' && store.session === null);
  if (gone && inRoom) {
    inRoom = false;
    board.reset();
    showView();
  }
  renderConnection();
  if (inRoom) renderLog();
}

store.subscribe((event) => {
  switch (event) {
    case 'session':
    case 'state':
      inRoom = true;
      showView();
      renderRoom();
      break;
    case 'error': {
      const err = store.lastError;
      if (err === null) break;
      showToast(err.text);
      if (err.code === 'nick_invalid') showNickError(err.text);
      if (inRoom) {
        board.shake();
        renderLog();
      }
      break;
    }
    case 'connection':
      handleConnection();
      break;
    case 'rematch':
      renderResult();
      break;
  }
});

// ---- room controls ----

rematchBtn.addEventListener('click', () => net.rematch());
leaveBtn.addEventListener('click', () => net.leave());

copyBtn.addEventListener('click', () => {
  const code = store.session !== null ? store.session.room : store.state !== null ? store.state.room : '';
  if (code === '') return;
  const done = (): void => {
    copyBtn.textContent = 'Copiado';
    setTimeout(() => {
      copyBtn.textContent = 'Copiar';
    }, COPY_FEEDBACK_MS);
  };
  navigator.clipboard.writeText(code).then(done, () => {
    showToast('No se pudo copiar el código.');
  });
});

// ---- start ----

updateNickCounter();
showView();
// A saved seat (page reload) is recovered with the stored token within the reconnection window.
if (net.resumeSaved()) {
  inRoom = true;
  showView();
  renderRoom();
}
