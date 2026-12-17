// Presentación e interacción del cliente (E1-RF-09, E1-RF-10, E1-RF-12; skill game_ui).
// Solo pinta el último session/state del servidor: no calcula reglas. Todo texto que procede
// de usuarios (apodos, código de sala) se pinta con textContent, nunca como marcado.
import { createBoard } from "./board.ts";
import { createNet } from "./net.ts";
import type { LostReason, NetStatus } from "./net.ts";
import { createStore } from "./state.ts";
import type { Color, ErrorMessage, LogEntry, Snapshot, StateMessage } from "./state.ts";

/** E1-RF-12: el contador del lobby muestra caracteres sobre 16 (el servidor valida). */
const NICK_MAX = 16;
/** E1-RF-01: longitud del código de sala. */
const ROOM_CODE_LENGTH = 6;
const TOAST_MS = 2800;
const COLORS: readonly Color[] = ["R", "A"];
const COLOR_LABEL: Record<Color, string> = { R: "Rojo", A: "Amarillo" };

/** Mensajes humanos en español por código de error (skill game_ui §Motion). */
const ERROR_TEXT: Record<string, string> = {
  not_your_turn: "No es tu turno: espera a que juegue tu rival.",
  column_full: "Esa columna está llena; elige otra.",
  invalid_column: "Esa columna no existe.",
  game_over: "La partida ya terminó.",
  spectator_cannot_move: "Estás como espectador: no puedes jugar.",
  room_full: "La sala está llena (máximo 8 espectadores).",
  nick_invalid: "El apodo debe tener entre 1 y 16 caracteres.",
  invalid_message: "El servidor no pudo procesar la petición.",
  rate_limited: "Demasiados mensajes seguidos; espera un momento.",
};

const LOST_TEXT: Record<LostReason, string> = {
  expired: "No se pudo volver a tiempo: la sesión anterior expiró.",
  rejected: "El servidor no aceptó recuperar la sesión anterior.",
  replaced: "La sesión se abrió en otra pestaña.",
};

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`falta el elemento #${id}`);
  return el;
}

function inputById(id: string): HTMLInputElement {
  const el = byId(id);
  if (!(el instanceof HTMLInputElement)) throw new Error(`#${id} no es un input`);
  return el;
}

function buttonById(id: string): HTMLButtonElement {
  const el = byId(id);
  if (!(el instanceof HTMLButtonElement)) throw new Error(`#${id} no es un botón`);
  return el;
}

/** Color contrario, solo para redactar textos. */
function otherColor(c: Color): Color {
  return c === "R" ? "A" : "R";
}

function nickOf(st: StateMessage, c: Color): string | null {
  const p = st.players.find((x) => x.color === c);
  return p === undefined ? null : p.nick;
}

/** "Rojo (Ana)": el color se nombra con texto, no solo con el color (game_ui §5). */
function label(st: StateMessage, c: Color): string {
  const n = nickOf(st, c);
  return n === null ? COLOR_LABEL[c] : `${COLOR_LABEL[c]} (${n})`;
}

function myColor(snap: Snapshot): Color | null {
  const s = snap.session;
  const st = snap.state;
  if (s === null || st === null || s.room !== st.room) return null;
  return s.role === "spectator" ? null : s.role;
}

/** E1-RF-10: turno o resultado, tal como lo dice el state del servidor. */
function statusText(st: StateMessage, me: Color | null): string {
  switch (st.status) {
    case "playing":
      if (st.players.length < 2) return "Esperando a un segundo jugador: comparte el código de sala.";
      if (st.turn === null) return "Partida en curso.";
      return st.turn === me ? `Tu turno: juegas con ${label(st, st.turn)}` : `Turno de ${label(st, st.turn)}`;
    case "win": {
      if (st.winner === null) return "Partida terminada.";
      const suffix = me === null ? "" : st.winner === me ? ": ¡has ganado!" : ": has perdido.";
      return `Gana ${label(st, st.winner)}${suffix}`;
    }
    case "draw":
      return "Empate: el tablero está lleno.";
    case "forfeit":
      if (st.winner === null) return "Partida terminada por abandono.";
      return `Gana ${label(st, st.winner)} por abandono de ${label(st, otherColor(st.winner))}`;
  }
}

function resultTitle(st: StateMessage): string {
  if (st.status === "draw") return "Empate";
  if (st.winner === null) return "Partida terminada";
  return st.status === "forfeit" ? `Gana ${COLOR_LABEL[st.winner]} por abandono` : `¡Gana ${COLOR_LABEL[st.winner]}!`;
}

function spectatorsText(n: number): string {
  return n === 1 ? "1 espectador" : `${n} espectadores`;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Registro de transparencia: resumen en texto de los 5 últimos mensajes del servidor. */
function logLine(e: LogEntry): string {
  const d = new Date(e.at);
  const at = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const m = e.message;
  if (m.type === "session") return `${at} session · sala ${m.room} · rol ${m.role}`;
  if (m.type === "state") return `${at} state · seq ${m.seq} · ${m.status}${m.turn === null ? "" : ` · turno ${m.turn}`}`;
  return `${at} error · ${m.code}`;
}

function start(): void {
  const store = createStore();
  const net = createNet(store);

  const lobby = byId("lobby");
  const roomEl = byId("room");
  const form = byId("lobby-form");
  const nick = inputById("nick");
  const nickCounter = byId("nick-counter");
  const nickError = byId("nick-error");
  const createBtn = buttonById("create");
  const joinCode = inputById("join-code");
  const joinBtn = buttonById("join");
  const joinError = byId("join-error");
  const lobbyConn = byId("lobby-conn");
  const roomCode = byId("room-code");
  const copyBtn = buttonById("copy-code");
  const spectators = byId("spectators");
  const roleChip = byId("my-role");
  const leaveBtn = buttonById("leave");
  const boardEl = byId("board");
  const status = byId("status");
  const logList = byId("event-log");
  const overlay = byId("result-overlay");
  const resultTitleEl = byId("result-title");
  const resultDetail = byId("result-detail");
  const rematchInfo = byId("rematch-info");
  const rematchBtn = buttonById("rematch");
  const reconnectToast = byId("reconnect-toast");
  const countdown = byId("reconnect-countdown");
  const toastEl = byId("error-toast");

  let lastAction: "create" | "join" | null = null;
  /** Sala en la que este cliente ya pidió revancha (E1-RF-09); se olvida al empezar otra partida. */
  let rematchRoom: string | null = null;
  let lastLost: LostReason | null = null;
  let wasInRoom = false;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  const toast = (text: string, kind: "error" | "info"): void => {
    toastEl.textContent = text;
    toastEl.dataset.kind = kind;
    toastEl.hidden = false;
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
      toastTimer = null;
    }, TOAST_MS);
  };

  const fieldError = (el: HTMLElement, text: string | null): void => {
    el.textContent = text ?? "";
    el.hidden = text === null;
  };

  const board = createBoard(boardEl, {
    onDrop(col: number): void {
      // Sin validar reglas: el servidor responde con state o con un error (E1-RF-04).
      if (!net.move(col)) toast("Sin conexión con el servidor: espera a que se restablezca.", "error");
    },
  });

  const updateCounter = (): void => {
    const n = [...nick.value].length;
    nickCounter.textContent = `${n}/${NICK_MAX}`;
    nickCounter.dataset.over = String(n > NICK_MAX);
  };

  const renderPlayers = (st: StateMessage, me: Color | null): void => {
    for (const color of COLORS) {
      const card = byId(`player-${color}`);
      const nickEl = byId(`player-${color}-nick`);
      const conn = byId(`player-${color}-conn`);
      const p = st.players.find((x) => x.color === color);
      // E1-RF-12: el apodo es texto, nunca marcado.
      nickEl.textContent = p === undefined ? "Esperando jugador…" : p.nick;
      card.dataset.empty = String(p === undefined);
      card.dataset.active = String(p !== undefined && st.status === "playing" && st.turn === color);
      card.dataset.connected = String(p?.connected ?? false);
      card.dataset.me = String(me === color);
      const connText = p === undefined ? "Sin jugador" : p.connected ? "Conectado" : "Desconectado";
      conn.setAttribute("aria-label", connText);
      conn.title = connText;
    }
  };

  // E1-RF-09: resultado y revancha; solo se sabe con certeza la aceptación propia.
  const renderResult = (st: StateMessage, me: Color | null): void => {
    const over = st.status !== "playing";
    overlay.hidden = !over;
    if (!over) return;
    resultTitleEl.textContent = resultTitle(st);
    resultTitleEl.dataset.winner = st.winner ?? "none";
    resultDetail.textContent = statusText(st, me);
    rematchBtn.hidden = me === null;
    if (me === null) {
      rematchInfo.textContent = "Los jugadores pueden pedir la revancha.";
      return;
    }
    const accepted = rematchRoom === st.room;
    rematchBtn.disabled = accepted;
    rematchBtn.textContent = accepted ? "Revancha pedida ✓" : "Revancha";
    rematchInfo.textContent = accepted
      ? `${label(st, me)} (tú): aceptada ✓ · ${label(st, otherColor(me))}: pendiente. Los colores se intercambian.`
      : "Ambos jugadores deben aceptar; los colores se intercambian.";
  };

  const render = (snap: Snapshot): void => {
    const st = snap.state;
    lobby.hidden = st !== null;
    roomEl.hidden = st === null;
    if (st === null) {
      board.clear();
      overlay.hidden = true;
      roomCode.textContent = "Sala —";
      logList.replaceChildren();
      wasInRoom = false;
      return;
    }
    const me = myColor(snap);
    if (st.status === "playing") rematchRoom = null;
    board.render({ state: st, me });
    roomCode.textContent = `Sala ${st.room}`;
    spectators.textContent = spectatorsText(st.spectators);
    status.textContent = statusText(st, me);
    status.dataset.status = st.status;
    status.dataset.turn = st.turn ?? "none";
    roleChip.textContent = me === null ? "Espectador" : `Juegas con ${COLOR_LABEL[me]}`;
    roleChip.dataset.role = me ?? "spectator";
    renderPlayers(st, me);
    renderResult(st, me);
    logList.replaceChildren(
      ...snap.log.map((e) => {
        const li = document.createElement("li");
        li.textContent = logLine(e);
        li.dataset.type = e.message.type;
        return li;
      }),
    );
    if (!wasInRoom) {
      wasInRoom = true;
      boardEl.focus({ preventScroll: true });
    }
  };

  const onError = (err: ErrorMessage, snap: Snapshot): void => {
    const text = ERROR_TEXT[err.code] ?? (err.message !== "" ? err.message : "Error del servidor.");
    if (snap.state === null) {
      if (err.code === "nick_invalid") fieldError(nickError, text);
      else if (lastAction === "join") {
        fieldError(joinError, err.code === "invalid_message" ? "No existe ninguna sala activa con ese código." : text);
      } else toast(text, "error");
      return;
    }
    toast(text, "error");
    board.shake();
  };

  store.subscribe((snap, last) => {
    render(snap);
    if (last === null) return;
    if (last.type === "error") onError(last, snap);
    else if (last.type === "session") {
      lastAction = null;
      fieldError(nickError, null);
      fieldError(joinError, null);
    }
  });

  // E1-RF-08: cuenta atrás de reconexión y aviso si la sesión se perdió.
  const onNet = (s: NetStatus): void => {
    const counting = s.phase === "reconnecting" && s.remainingMs !== null;
    reconnectToast.hidden = !counting;
    if (counting && s.remainingMs !== null) countdown.textContent = `${Math.ceil(s.remainingMs / 1000)} s`;
    lobbyConn.textContent =
      s.phase === "open" ? "" : s.phase === "connecting" ? "Conectando con el servidor…" : "Reconectando…";
    roomEl.dataset.connection = s.phase;
    if (s.lost !== null && s.lost !== lastLost) {
      toast(LOST_TEXT[s.lost], "error");
      rematchRoom = null;
      store.reset();
    }
    lastLost = s.lost;
  };
  net.onStatus(onNet);

  const doCreate = (): void => {
    fieldError(nickError, null);
    fieldError(joinError, null);
    lastAction = "create";
    if (!net.create(nick.value)) toast("Sin conexión con el servidor.", "error");
  };

  const doJoin = (): void => {
    fieldError(nickError, null);
    fieldError(joinError, null);
    const code = joinCode.value.trim().toUpperCase();
    if (code.length !== ROOM_CODE_LENGTH) {
      fieldError(joinError, `El código tiene ${ROOM_CODE_LENGTH} caracteres.`);
      joinCode.focus();
      return;
    }
    lastAction = "join";
    if (!net.join(code, nick.value)) toast("Sin conexión con el servidor.", "error");
  };

  nick.addEventListener("input", () => {
    updateCounter();
    fieldError(nickError, null);
  });
  joinCode.addEventListener("input", () => {
    // Formato del campo: mayúsculas y alfabeto A–Z 2–9.
    const clean = joinCode.value.toUpperCase().replace(/[^A-Z2-9]/g, "").slice(0, ROOM_CODE_LENGTH);
    if (clean !== joinCode.value) joinCode.value = clean;
    fieldError(joinError, null);
  });
  createBtn.addEventListener("click", doCreate);
  joinBtn.addEventListener("click", doJoin);
  form.addEventListener("submit", (ev: Event) => {
    ev.preventDefault();
    if (document.activeElement === joinCode) doJoin();
    else doCreate();
  });

  copyBtn.addEventListener("click", () => {
    const code = store.snapshot().state?.room;
    if (code === undefined) return;
    const clip: Clipboard | undefined = navigator.clipboard;
    if (clip === undefined) {
      toast(`Código de sala: ${code}`, "info");
      return;
    }
    clip.writeText(code).then(
      () => toast("Código copiado.", "info"),
      () => toast(`Código de sala: ${code}`, "info"),
    );
  });

  rematchBtn.addEventListener("click", () => {
    const st = store.snapshot().state;
    if (st === null) return;
    if (!net.rematch()) {
      toast("Sin conexión con el servidor.", "error");
      return;
    }
    rematchRoom = st.room;
    render(store.snapshot());
  });

  leaveBtn.addEventListener("click", () => {
    rematchRoom = null;
    net.leave();
    nick.focus();
  });

  updateCounter();
  render(store.snapshot());
  onNet(net.status());
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
else start();
