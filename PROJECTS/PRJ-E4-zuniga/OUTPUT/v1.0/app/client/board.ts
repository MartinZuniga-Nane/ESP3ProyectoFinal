// Board view: paints the authoritative state and never computes rules. (Ex-E4-RF-10)
import type { Color, StateMessage } from './state.ts';

// Ex-RF-03: default dimensions, used only before the first state arrives.
// Once a state is received the grid follows the board sent by the server.
export const BOARD_ROWS = 8;
export const BOARD_COLS = 8;

const PIECE_NAME: Record<Color, string> = { N: 'ficha negra', B: 'ficha blanca' };
const SHAKE_MS = 400;

function pieceOf(ch: string | undefined): Color | null {
  return ch === 'N' || ch === 'B' ? ch : null;
}

function setText(testId: string, text: string): void {
  const el = document.querySelector<HTMLElement>("[data-testid='" + testId + "']");
  if (el !== null) el.textContent = text;
}

export class BoardView {
  private readonly root: HTMLElement;
  private readonly onMove: (row: number, col: number) => void;
  private cells: HTMLButtonElement[][] = [];
  private rows = 0;
  private cols = 0;
  private prev: string[] | null = null;
  private prevSeq = -1;
  private focusRow = 0;
  private focusCol = 0;
  private shakeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(root: HTMLElement, onMove: (row: number, col: number) => void) {
    this.root = root;
    this.onMove = onMove;
    root.addEventListener('keydown', (ev: KeyboardEvent) => this.onKey(ev));
    root.addEventListener('focusin', (ev: FocusEvent) => this.onFocusIn(ev));
    this.build(BOARD_ROWS, BOARD_COLS);
  }

  private label(r: number, c: number, piece: Color | null, legal: boolean): string {
    const what = piece !== null ? PIECE_NAME[piece] : legal ? 'jugada posible' : 'vacia';
    return 'Fila ' + (r + 1) + ', columna ' + (c + 1) + ': ' + what;
  }

  // Creates the cells cell-<row>-<col>; row 0 is the top row.
  private build(rows: number, cols: number): void {
    this.rows = rows;
    this.cols = cols;
    this.cells = [];
    this.prev = null;
    this.prevSeq = -1;
    this.focusRow = 0;
    this.focusCol = 0;
    this.root.style.setProperty('--rows', String(rows));
    this.root.style.setProperty('--cols', String(cols));
    const rowEls: HTMLElement[] = [];
    for (let r = 0; r < rows; r++) {
      const rowEl = document.createElement('div');
      rowEl.className = 'board-row';
      rowEl.setAttribute('role', 'row');
      const line: HTMLButtonElement[] = [];
      for (let c = 0; c < cols; c++) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'cell';
        cell.setAttribute('data-testid', 'cell-' + r + '-' + c);
        cell.dataset.row = String(r);
        cell.dataset.col = String(c);
        cell.tabIndex = r === 0 && c === 0 ? 0 : -1;
        cell.setAttribute('aria-label', this.label(r, c, null, false));
        // Enter and Space activate a button natively, so keyboard play ends up here too.
        cell.addEventListener('click', () => this.onMove(r, c));
        rowEl.appendChild(cell);
        line.push(cell);
      }
      rowEls.push(rowEl);
      this.cells.push(line);
    }
    this.root.replaceChildren(...rowEls);
  }

  private play(el: HTMLElement, name: 'flip' | 'pop'): void {
    el.classList.remove('flip', 'pop');
    void el.offsetWidth; // restart the CSS animation
    el.classList.add(name);
    el.addEventListener('animationend', () => el.classList.remove(name), { once: true });
  }

  private paintPiece(cell: HTMLElement, piece: Color | null, before: Color | null, animate: boolean): void {
    let el = cell.querySelector<HTMLElement>('.piece');
    if (piece === null) {
      if (el !== null) el.remove();
      cell.removeAttribute('data-piece');
      return;
    }
    cell.setAttribute('data-piece', piece);
    if (el === null) {
      el = document.createElement('span');
      el.setAttribute('aria-hidden', 'true');
      cell.appendChild(el);
    }
    if (!el.classList.contains('piece-' + piece)) el.className = 'piece piece-' + piece;
    // Presentation only: animations never delay applying the state.
    if (animate) {
      if (before === null) this.play(el, 'pop');
      else if (before !== piece) this.play(el, 'flip');
    }
  }

  // Paints exactly what the server sent: pieces, legal_moves, scores and seq.
  render(state: StateMessage): void {
    const rows = state.board.length;
    const cols = rows > 0 ? state.board[0].length : 0;
    if (rows !== this.rows || cols !== this.cols) this.build(rows, cols);
    const previous = this.prev;
    // A lower seq means a rematch: repaint without animations.
    const animate = previous !== null && state.seq >= this.prevSeq;
    const legal = new Set<string>();
    for (const [r, c] of state.legal_moves) legal.add(r + ',' + c);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = this.cells[r][c];
        const piece = pieceOf(state.board[r][c]);
        const before = previous !== null ? pieceOf(previous[r]?.[c]) : null;
        this.paintPiece(cell, piece, before, animate);
        const isLegal = legal.has(r + ',' + c);
        if (isLegal) cell.setAttribute('data-legal', 'true');
        else cell.removeAttribute('data-legal');
        cell.setAttribute('aria-label', this.label(r, c, piece, isLegal));
      }
    }
    this.prev = [...state.board];
    this.prevSeq = state.seq;
    this.root.dataset.seq = String(state.seq);
    this.root.dataset.turn = state.turn ?? '';
    this.root.dataset.status = state.status;
    setText('score-N', String(state.scores.N));
    setText('score-B', String(state.scores.B));
  }

  // Back to an empty grid (leaving the room).
  reset(): void {
    this.build(BOARD_ROWS, BOARD_COLS);
    this.root.dataset.seq = '0';
    this.root.dataset.turn = '';
    this.root.dataset.status = '';
  }

  // Short shake after a server error.
  shake(): void {
    this.root.classList.remove('shake');
    void this.root.offsetWidth;
    this.root.classList.add('shake');
    if (this.shakeTimer !== null) clearTimeout(this.shakeTimer);
    this.shakeTimer = setTimeout(() => {
      this.root.classList.remove('shake');
      this.shakeTimer = null;
    }, SHAKE_MS);
  }

  private setRoving(r: number, c: number): void {
    const old = this.cells[this.focusRow]?.[this.focusCol];
    if (old !== undefined) old.tabIndex = -1;
    const next = this.cells[r]?.[c];
    if (next === undefined) return;
    next.tabIndex = 0;
    this.focusRow = r;
    this.focusCol = c;
  }

  private onFocusIn(ev: FocusEvent): void {
    const target = ev.target;
    if (!(target instanceof HTMLElement)) return;
    const cell = target.closest<HTMLElement>('.cell');
    if (cell === null) return;
    this.setRoving(Number(cell.dataset.row), Number(cell.dataset.col));
  }

  // Arrow keys move the focus between cells.
  private onKey(ev: KeyboardEvent): void {
    let dr = 0;
    let dc = 0;
    switch (ev.key) {
      case 'ArrowUp':
        dr = -1;
        break;
      case 'ArrowDown':
        dr = 1;
        break;
      case 'ArrowLeft':
        dc = -1;
        break;
      case 'ArrowRight':
        dc = 1;
        break;
      default:
        return;
    }
    const target = ev.target;
    if (!(target instanceof HTMLElement)) return;
    const cell = target.closest<HTMLElement>('.cell');
    if (cell === null) return;
    ev.preventDefault();
    const r = Math.min(this.rows - 1, Math.max(0, Number(cell.dataset.row) + dr));
    const c = Math.min(this.cols - 1, Math.max(0, Number(cell.dataset.col) + dc));
    this.setRoving(r, c);
    this.cells[r][c].focus();
  }
}
