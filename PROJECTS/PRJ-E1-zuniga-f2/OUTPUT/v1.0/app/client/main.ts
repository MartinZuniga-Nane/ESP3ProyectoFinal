// Cliente: presentacion e interaccion (E1-RF-10, E1-RF-12).
// Todo texto de usuario (apodos) se escribe con textContent; el cliente no calcula reglas.
import { BoardView } from './board.ts';
import { net } from './net.ts';
import { ERROR_TEXT, RECONNECT_WINDOW_MS, store } from './state.ts';
import type { Color, ServerState, SessionInfo, Snapshot } from './state.ts';

const NICK_MAX = 16;
const ERROR_TOAST_MS = 3500;
const COLORS: Color[] = ['R', 'A'];
const COLOR_NAME: Record<Color, string> = { R: 'Rojo', A: 'Amarillo' };

function byId<T extends HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (e === null) throw new Error('Falta #' + id);
  return e as T;
}

// Evita reescribir texto identico (no repite anuncios de lectores de pantalla).
function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

const lobby = byId<HTMLElement>('lobby');
const roomSection = byId<HTMLElement>('room');
const nickInput = byId<HTMLInputElement>('nick');
const nickCount = byId<HTMLElement>('nick-count');
const nickError = byId<HTMLElement>('nick-error');
const createBtn = byId<HTMLButtonElement>('create');
const joinInput = byId<HTMLInputElement>('join-code');
const joinBtn = byId<HTMLButtonElement>('join');
const roomCode = byId<HTMLElement>('room-code');
const copyBtn = byId<HTMLButtonElement>('copy-code');
const spectatorsEl = byId<HTMLElement>('spectators');
const boardEl = byId<HTMLElement>('board');
const statusEl = byId<HTMLElement>('status');
const resultEl = byId<HTMLElement>('result');
const resultText = byId<HTMLElement>('result-text');
const rematchBtn = byId<HTMLButtonElement>('rematch');
const rematchInfo = byId<HTMLElement>('rematch-info');
const eventLog = byId<HTMLElement>('event-log');
const reconnectToast = byId<HTMLElement>('reconnect-toast');
const errorToast = byId<HTMLElement>('error-toast');

interface CardParts {
  card: HTMLElement;
  nick: HTMLElement | null;
  name: HTMLElement | null;
}

function cardParts(color: Color): CardParts {
  const card = byId<HTMLElement>('player-' + color);
  return {
    card,
    nick: card.querySelector<HTMLElement>('.player-nick'),
    name: card.querySelector<HTMLElement>('.player-color'),
  };
}

const cards: Record<Color, CardParts> = { R: cardParts('R'), A: cardParts('A') };

const boardView = new BoardView(boardEl, (col) => {
  const s = store.get().session;
  if (s !== null) net.move(s.room, col);
});

// Revancha: el servidor no informa quien acepto; solo se recuerda la peticion propia.
let rematchSent = false;
let lastRoom = '';

function nickOf(state: ServerState, color: Color | null): string | null {
  if (color === null) return null;
  const p = state.players.find((x) => x.color === color);
  return p ? p.nick : null;
}

function who(state: ServerState, color: Color | null): string {
  if (color === null) return '';
  const nick = nickOf(state, color);
  return COLOR_NAME[color] + (nick !== null ? ' (' + nick + ')' : '');
}

function statusLine(state: ServerState, role: SessionInfo['role']): string {
  switch (state.status) {
    case 'playing':
      if (state.players.length < 2) return 'Esperando al segundo jugador: comparte el código de sala.';
      if (state.turn === null) return '';
      return (role === state.turn ? 'Tu turno: ' : 'Turno de ') + who(state, state.turn);
    case 'win':
      return 'Ganó ' + who(state, state.winner) + (role === state.winner ? ' · ¡Ganaste!' : '');
    case 'draw':
      return 'Empate: el tablero está lleno.';
    case 'forfeit':
      return 'Abandono: gana ' + who(state, state.winner) + (role === state.winner ? ' · ¡Ganaste!' : '');
  }
}

function resultLine(state: ServerState): string {
  switch (state.status) {
    case 'win':
      return '¡Gana ' + who(state, state.winner) + '!';
    case 'draw':
      return 'Empate: nadie logró cuatro en línea.';
    case 'forfeit':
      return who(state, state.winner) + ' gana: el rival abandonó la partida.';
    default:
      return '';
  }
}

function renderRoom(session: SessionInfo, state: ServerState): void {
  if (state.room !== lastRoom) {
    lastRoom = state.room;
    rematchSent = false;
  }
  if (state.status === 'playing') rematchSent = false;
  const playing = state.status === 'playing' && state.players.length >= 2;

  setText(roomCode, 'Sala ' + state.room);
  setText(spectatorsEl, String(state.spectators));

  for (const color of COLORS) {
    const parts = cards[color];
    const info = state.players.find((p) => p.color === color);
    if (parts.nick) setText(parts.nick, info ? info.nick : 'Esperando…');
    if (parts.name) setText(parts.name, COLOR_NAME[color] + ' (' + color + ')');
    parts.card.dataset.connected = info ? String(info.connected) : 'none';
    parts.card.title = info ? (info.connected ? 'Conectado' : 'Desconectado') : 'Sin jugador';
    parts.card.classList.toggle('active', playing && state.turn === color);
    parts.card.classList.toggle('me', session.role === color);
  }

  boardView.render(state);
  boardEl.setAttribute('data-seq', String(state.seq));

  setText(statusEl, statusLine(state, session.role));
  statusEl.dataset.status = state.status;
  statusEl.dataset.turn = state.turn ?? '';

  const over = state.status !== 'playing';
  resultEl.hidden = !over;
  if (over) {
    setText(resultText, resultLine(state));
    resultEl.dataset.status = state.status;
    resultEl.dataset.winner = state.winner ?? '';
    const spectator = session.role === 'spectator';
    rematchBtn.hidden = spectator;
    rematchBtn.disabled = rematchSent;
    if (spectator) setText(rematchInfo, 'Los jugadores pueden pedir la revancha.');
    else if (rematchSent) setText(rematchInfo, 'Esperando al rival… (los colores se intercambian)');
    else setText(rematchInfo, 'Deben aceptar los dos jugadores; los colores se intercambian.');
  }
}

// Cuenta atras de la ventana de reconexion (E1-RF-08).
let countdown: ReturnType<typeof setInterval> | null = null;

function reconnectText(since: number): string {
  const left = Math.max(0, RECONNECT_WINDOW_MS - (Date.now() - since));
  if (left === 0) return 'Reconectando… el plazo terminó; si no vuelves pierdes por abandono.';
  return 'Reconectando… quedan ' + Math.ceil(left / 1000) + ' s para volver a la partida.';
}

function renderReconnect(snap: Snapshot): void {
  const since = snap.disconnectedAt;
  if (since === null) {
    reconnectToast.hidden = true;
    if (countdown !== null) {
      clearInterval(countdown);
      countdown = null;
    }
    return;
  }
  reconnectToast.hidden = false;
  setText(reconnectToast, reconnectText(since));
  if (countdown === null) {
    countdown = setInterval(() => {
      const d = store.get().disconnectedAt;
      if (d !== null) setText(reconnectToast, reconnectText(d));
    }, 250);
  }
}

// Errores del servidor: toast en espanol y sacudida del tablero.
let lastError: Snapshot['error'] = null;
let errorTimer: ReturnType<typeof setTimeout> | null = null;

function renderError(snap: Snapshot): void {
  const e = snap.error;
  if (e === null || e === lastError) return;
  lastError = e;
  errorToast.textContent = e.text;
  errorToast.hidden = false;
  if (!roomSection.hidden) boardView.shake();
  if (e.code === 'nick_invalid') nickError.textContent = e.text;
  if (errorTimer !== null) clearTimeout(errorTimer);
  errorTimer = setTimeout(() => {
    errorToast.hidden = true;
    errorTimer = null;
  }, ERROR_TOAST_MS);
}

// Registro compacto de los ultimos mensajes del servidor.
let lastLog: string[] | null = null;

function renderLog(snap: Snapshot): void {
  if (snap.log === lastLog) return;
  lastLog = snap.log;
  const items = snap.log.map((line) => {
    const li = document.createElement('li');
    li.textContent = line;
    return li;
  });
  eventLog.replaceChildren(...items);
}

function render(snap: Snapshot): void {
  const session = snap.session;
  const state = snap.state;
  const inRoom = session !== null && state !== null;
  lobby.hidden = inRoom;
  roomSection.hidden = !inRoom;
  if (session !== null && state !== null) renderRoom(session, state);
  renderLog(snap);
  renderReconnect(snap);
  renderError(snap);
}

// Lobby: contador vivo del apodo (E1-RF-12); la validez final la decide el servidor.
function updateNickCounter(): void {
  const n = [...nickInput.value].length;
  setText(nickCount, n + '/' + NICK_MAX);
  nickCount.dataset.over = String(n > NICK_MAX);
  if (n > NICK_MAX) setText(nickError, ERROR_TEXT.nick_invalid);
  else if (nickError.textContent === ERROR_TEXT.nick_invalid) setText(nickError, '');
}

function doCreate(): void {
  net.create(nickInput.value);
}

function doJoin(): void {
  net.join(joinInput.value, nickInput.value);
}

nickInput.addEventListener('input', updateNickCounter);
nickInput.addEventListener('keydown', (ev: KeyboardEvent) => {
  if (ev.key === 'Enter') doCreate();
});
joinInput.addEventListener('input', () => {
  const v = joinInput.value.toUpperCase().replace(/[^A-Z2-9]/g, '');
  if (v !== joinInput.value) joinInput.value = v;
});
joinInput.addEventListener('keydown', (ev: KeyboardEvent) => {
  if (ev.key === 'Enter') doJoin();
});
createBtn.addEventListener('click', doCreate);
joinBtn.addEventListener('click', doJoin);

rematchBtn.addEventListener('click', () => {
  const s = store.get().session;
  if (s === null) return;
  rematchSent = true;
  net.rematch(s.room);
  render(store.get());
});

copyBtn.addEventListener('click', () => {
  const code = store.get().state?.room;
  if (code === undefined) return;
  const label = copyBtn.querySelector<HTMLElement>('span');
  const done = (): void => {
    if (label === null) return;
    label.textContent = '¡Copiado!';
    setTimeout(() => {
      label.textContent = 'Copiar';
    }, 1500);
  };
  void navigator.clipboard.writeText(code).then(done, () => {});
});

document.addEventListener('keydown', (ev: KeyboardEvent) => {
  if (roomSection.hidden) return;
  boardView.handleKey(ev);
});

updateNickCounter();
render(store.get());
store.subscribe(render);
net.start();
