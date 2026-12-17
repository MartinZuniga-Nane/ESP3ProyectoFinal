// Tablero (E1-RF-10; skill game_ui): pinta el state autoritativo recibido, sin calcular reglas.
// Ancho y alto salen de state.board (E1-RF-03 fija las dimensiones en el servidor); aquí no se
// escriben a mano. La caída de la ficha (≈420 ms) es solo presentación: el DOM refleja el
// state en cuanto llega y la animación se superpone después, sin retrasarlo.
import type { Color, StateMessage } from "./state.ts";

/** Duración de la animación de caída (la curva visual vive en app.css). */
export const DROP_MS = 420;
/** Duración de la sacudida del tablero ante un error del servidor. */
const SHAKE_MS = 380;

export interface BoardOptions {
  /** El usuario pidió soltar una ficha en `col`; el servidor decide si es válida (E1-RF-04). */
  onDrop(col: number): void;
}

export interface BoardRender {
  state: StateMessage;
  /** Color de este cliente; null si es espectador. */
  me: Color | null;
}

export interface BoardView {
  /** Aplica el state de inmediato y actualiza data-seq. */
  render(view: BoardRender): void;
  /** Vacía el tablero (vuelta al lobby). */
  clear(): void;
  /** Sacudida breve ante un error del servidor (solo presentación). */
  shake(): void;
  /** Columna seleccionada con el teclado. */
  selected(): number;
}

const COLOR_NAME: Record<Color, string> = { R: "rojo", A: "amarillo" };

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Lee una casilla tal como la envió el servidor (".", "R" o "A"). */
function pieceAt(board: readonly string[], r: number, c: number): Color | null {
  const row = board[r];
  if (row === undefined) return null;
  const ch = row.charAt(c);
  return ch === "R" || ch === "A" ? ch : null;
}

/**
 * Crea el tablero dentro de `root` (el elemento data-testid="board"). Genera un control por
 * columna (col-0…col-(ancho-1)) y una celda por casilla (cell-<fila>-<col>).
 */
export function createBoard(root: HTMLElement, opts: BoardOptions): BoardView {
  const colsRow = document.createElement("div");
  colsRow.className = "board-cols";
  const grid = document.createElement("div");
  grid.className = "board-grid";
  root.replaceChildren(colsRow, grid);

  let rows = 0;
  let width = 0;
  let buttons: HTMLButtonElement[] = [];
  let cells: HTMLDivElement[][] = [];
  let sel = 0;
  let prev: { room: string; seq: number; board: string[] } | null = null;
  let shakeTimer: ReturnType<typeof setTimeout> | null = null;

  const select = (col: number): void => {
    if (width === 0) return;
    sel = Math.max(0, Math.min(width - 1, col));
    buttons.forEach((b, c) => {
      b.dataset.selected = String(c === sel);
    });
    const btn = buttons[sel];
    if (btn !== undefined) root.setAttribute("aria-activedescendant", btn.id);
  };

  const drop = (col: number): void => {
    select(col);
    opts.onDrop(col);
    root.focus({ preventScroll: true });
  };

  // E1-RF-10: la estructura se genera a partir de las dimensiones del state recibido.
  const build = (h: number, w: number): void => {
    rows = h;
    width = w;
    root.style.setProperty("--cols", String(Math.max(w, 1)));
    root.style.setProperty("--rows", String(Math.max(h, 1)));
    buttons = [];
    for (let c = 0; c < w; c++) {
      const b = document.createElement("button");
      b.type = "button";
      b.id = `board-col-${c}`;
      b.className = "col-btn";
      b.setAttribute("data-testid", `col-${c}`);
      b.dataset.col = String(c);
      b.dataset.selected = "false";
      b.tabIndex = -1;
      b.setAttribute("aria-label", `Soltar ficha en la columna ${c + 1}`);
      const ghost = document.createElement("span");
      ghost.className = "ghost";
      ghost.setAttribute("aria-hidden", "true");
      b.append(ghost);
      b.addEventListener("click", () => drop(c));
      buttons.push(b);
    }
    colsRow.replaceChildren(...buttons);
    cells = [];
    const flat: HTMLDivElement[] = [];
    for (let r = 0; r < h; r++) {
      const line: HTMLDivElement[] = [];
      for (let c = 0; c < w; c++) {
        const cell = document.createElement("div");
        cell.className = "cell";
        cell.setAttribute("data-testid", `cell-${r}-${c}`);
        cell.dataset.row = String(r);
        cell.dataset.col = String(c);
        cell.dataset.piece = "empty";
        const disc = document.createElement("span");
        disc.className = "disc";
        disc.setAttribute("aria-hidden", "true");
        cell.append(disc);
        cell.addEventListener("click", () => drop(c));
        line.push(cell);
        flat.push(cell);
      }
      cells.push(line);
    }
    grid.replaceChildren(...flat);
    prev = null;
    if (w > 0) select(Math.min(sel, w - 1));
    else root.removeAttribute("aria-activedescendant");
  };

  /** Pinta una casilla; data-win="true" solo en las celdas de win_cells (E1-RF-05/10). */
  const paint = (cell: HTMLDivElement, r: number, c: number, piece: Color | null, win: boolean): HTMLElement => {
    const disc = cell.firstElementChild;
    if (!(disc instanceof HTMLElement)) throw new Error("celda sin ficha");
    cell.dataset.piece = piece ?? "empty";
    disc.className = piece === null ? "disc" : `disc disc-${piece}`;
    if (win) cell.setAttribute("data-win", "true");
    else cell.removeAttribute("data-win");
    const what = piece === null ? "vacía" : `ficha ${COLOR_NAME[piece]}${win ? " ganadora" : ""}`;
    cell.title = `Fila ${r + 1}, columna ${c + 1}: ${what}`;
    return disc;
  };

  const render = ({ state, me }: BoardRender): void => {
    const h = state.board.length;
    const w = h > 0 ? state.board[0].length : 0;
    if (h !== rows || w !== width) build(h, w);
    const wins = new Set(state.win_cells.map(([r, c]) => `${r}:${c}`));
    // Solo presentación: se anima la ficha nueva cuando llega el state siguiente de la misma sala.
    const before = prev !== null && prev.room === state.room && state.seq === prev.seq + 1 ? prev.board : null;
    const animate = before !== null && !prefersReducedMotion();
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < width; c++) {
        const piece = pieceAt(state.board, r, c);
        const disc = paint(cells[r][c], r, c, piece, wins.has(`${r}:${c}`));
        if (animate && before !== null && piece !== null && pieceAt(before, r, c) === null) {
          disc.style.setProperty("--drop-rows", String(r + 1));
          void disc.offsetWidth; // reinicia la animación CSS
          disc.classList.add("dropping");
          window.setTimeout(() => disc.classList.remove("dropping"), DROP_MS + 80);
        }
      }
    }
    const canPlay = state.status === "playing" && me !== null && state.turn === me;
    root.dataset.canPlay = String(canPlay);
    root.dataset.status = state.status;
    for (const b of buttons) b.dataset.ghost = me ?? "";
    root.setAttribute("aria-label", `Tablero de ${width} columnas por ${rows} filas`);
    // E1-RF-07/10: data-seq refleja el último state ya pintado.
    root.dataset.seq = String(state.seq);
    prev = { room: state.room, seq: state.seq, board: state.board.slice() };
  };

  // skill game_ui: ←/→ seleccionan columna, Enter/Espacio sueltan, dígitos saltan a una columna.
  root.addEventListener("keydown", (ev: KeyboardEvent) => {
    if (width === 0 || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const k = ev.key;
    if (k === "ArrowLeft") select(sel - 1);
    else if (k === "ArrowRight") select(sel + 1);
    else if (k === "Home") select(0);
    else if (k === "End") select(width - 1);
    else if (k === "Enter" || k === " " || k === "Spacebar") {
      if (!ev.repeat) opts.onDrop(sel);
    } else if (k.length === 1 && k >= "1" && k <= "9") {
      const n = Number(k) - 1;
      if (n >= width) return;
      select(n);
    } else return;
    ev.preventDefault();
  });

  return {
    render,
    clear(): void {
      build(0, 0);
      root.dataset.seq = "0";
      root.removeAttribute("data-status");
      root.dataset.canPlay = "false";
    },
    shake(): void {
      if (prefersReducedMotion()) return;
      root.classList.remove("shake");
      void root.offsetWidth;
      root.classList.add("shake");
      if (shakeTimer !== null) clearTimeout(shakeTimer);
      shakeTimer = setTimeout(() => {
        root.classList.remove("shake");
        shakeTimer = null;
      }, SHAKE_MS);
    },
    selected: (): number => sel,
  };
}
