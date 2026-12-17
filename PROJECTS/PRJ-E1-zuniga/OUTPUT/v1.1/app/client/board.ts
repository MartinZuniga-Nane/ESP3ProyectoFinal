// E1-RF-10: board view. Pure rendering of the authoritative state; no game rules here.
// Rows and columns come from the server state (the server derives them from the SPEC constants in engine.ts),
// so nothing is hardcoded in the client.
import { boardSize } from './state.ts';
import type { Cell, StateMessage } from './state.ts';

export type PickHandler = (col: number) => void;

const COLOR_LABEL: Record<string, string> = { R: 'Rojo', A: 'Amarillo' };

function key(r: number, c: number): string {
  return r + ',' + c;
}

export class BoardView {
  private readonly root: HTMLElement;
  private readonly onPick: PickHandler;
  private grid: HTMLElement | null = null;
  private lineLayer: HTMLElement | null = null;
  private buttons: HTMLButtonElement[] = [];
  private cells: HTMLElement[][] = [];
  private pieces: HTMLElement[][] = [];
  private rows = 0;
  private cols = 0;
  private prevBoard: string[] | null = null;
  private prevRoom = '';
  private prevSeq = -1;
  private selected = -1;

  constructor(root: HTMLElement, onPick: PickHandler) {
    this.root = root;
    this.onPick = onPick;
  }

  // E1-RF-10: one clickable control per column (col-N) and one element per cell (cell-row-col).
  private build(rows: number, cols: number): void {
    this.rows = rows;
    this.cols = cols;
    this.buttons = [];
    this.cells = [];
    this.pieces = [];
    this.selected = -1;

    const grid = document.createElement('div');
    grid.className = 'cols';
    grid.style.setProperty('--cols', String(cols));
    grid.style.setProperty('--rows', String(rows));
    for (let r = 0; r < rows; r++) {
      this.cells.push([]);
      this.pieces.push([]);
    }
    for (let c = 0; c < cols; c++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'col';
      btn.setAttribute('data-testid', 'col-' + c);
      btn.dataset.col = String(c);
      btn.setAttribute('aria-label', 'Columna ' + (c + 1));
      const ghost = document.createElement('span');
      ghost.className = 'ghost';
      ghost.setAttribute('aria-hidden', 'true');
      btn.appendChild(ghost);
      for (let r = 0; r < rows; r++) {
        const cell = document.createElement('span');
        cell.className = 'cell';
        cell.setAttribute('data-testid', 'cell-' + r + '-' + c);
        cell.setAttribute('role', 'img');
        const piece = document.createElement('span');
        piece.className = 'piece';
        piece.setAttribute('aria-hidden', 'true');
        cell.appendChild(piece);
        btn.appendChild(cell);
        this.cells[r].push(cell);
        this.pieces[r].push(piece);
      }
      btn.addEventListener('click', () => this.onPick(c));
      btn.addEventListener('focus', () => {
        this.selected = c;
      });
      grid.appendChild(btn);
      this.buttons.push(btn);
    }
    const layer = document.createElement('div');
    layer.className = 'win-lines';
    layer.setAttribute('aria-hidden', 'true');
    grid.appendChild(layer);
    this.lineLayer = layer;
    this.grid = grid;
    this.root.replaceChildren(grid);
  }

  // Applies the state immediately; the drop animation is purely visual and never delays this.
  render(state: StateMessage): void {
    const { rows, cols } = boardSize(state);
    if (this.grid === null || rows !== this.rows || cols !== this.cols) {
      this.build(rows, cols);
      this.prevBoard = null;
    }
    const animate = this.prevBoard !== null && this.prevRoom === state.room && state.seq === this.prevSeq + 1;
    const wins = new Set<string>(state.win_cells.map(([r, c]) => key(r, c)));

    for (let r = 0; r < rows; r++) {
      const line = state.board[r];
      const before = this.prevBoard !== null ? this.prevBoard[r] : undefined;
      for (let c = 0; c < cols; c++) {
        const ch = line.charAt(c);
        const color = ch === 'R' || ch === 'A' ? ch : '';
        const cell = this.cells[r][c];
        const piece = this.pieces[r][c];
        cell.dataset.color = color === '' ? 'empty' : color;
        const label = color === '' ? 'vacía' : COLOR_LABEL[color];
        cell.setAttribute('aria-label', 'Fila ' + (r + 1) + ', columna ' + (c + 1) + ': ' + label);
        if (wins.has(key(r, c))) cell.setAttribute('data-win', 'true');
        else cell.removeAttribute('data-win');
        if (animate && color !== '' && (before === undefined || before.charAt(c) !== ch)) {
          piece.style.setProperty('--row', String(r));
          piece.classList.remove('drop');
          void piece.offsetWidth;
          piece.classList.add('drop');
          piece.addEventListener('animationend', () => piece.classList.remove('drop'), { once: true });
        } else if (color === '') {
          piece.classList.remove('drop');
        }
      }
    }

    this.root.dataset.seq = String(state.seq);
    this.root.dataset.turn = state.turn === null ? '' : state.turn;
    this.root.dataset.status = state.status;
    this.drawLines(state.win_cells);
    this.prevBoard = state.board.slice();
    this.prevRoom = state.room;
    this.prevSeq = state.seq;
  }

  // Thin glowing line through each winning run, derived only from the server win_cells.
  private drawLines(cells: Cell[]): void {
    const layer = this.lineLayer;
    if (layer === null) return;
    layer.replaceChildren();
    if (cells.length === 0) return;
    const set = new Set<string>(cells.map(([r, c]) => key(r, c)));
    const dirs: Cell[] = [
      [0, 1],
      [1, 0],
      [1, 1],
      [1, -1],
    ];
    for (const [dr, dc] of dirs) {
      for (const [r, c] of cells) {
        if (set.has(key(r - dr, c - dc))) continue;
        let len = 1;
        while (set.has(key(r + dr * len, c + dc * len))) len++;
        if (len < 4) continue;
        this.addLine(layer, r, c, r + dr * (len - 1), c + dc * (len - 1));
      }
    }
  }

  private addLine(layer: HTMLElement, r0: number, c0: number, r1: number, c1: number): void {
    const dx = c1 - c0;
    const dy = r1 - r0;
    const dist = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    const line = document.createElement('div');
    line.className = 'win-line';
    line.style.left = ((c0 + 0.5) / this.cols) * 100 + '%';
    line.style.top = ((r0 + 0.5) / this.rows) * 100 + '%';
    line.style.width = (dist / this.cols) * 100 + '%';
    line.style.transform = 'rotate(' + angle + 'rad)';
    layer.appendChild(line);
  }

  // Short shake after a server error.
  shake(): void {
    this.root.classList.remove('shake');
    void this.root.offsetWidth;
    this.root.classList.add('shake');
    window.setTimeout(() => this.root.classList.remove('shake'), 450);
  }

  // Keyboard support: select and focus a column.
  select(col: number): void {
    if (this.buttons.length === 0) return;
    const c = Math.max(0, Math.min(this.buttons.length - 1, col));
    this.selected = c;
    this.buttons[c].focus();
  }

  moveSelection(delta: number): void {
    const n = this.buttons.length;
    if (n === 0) return;
    if (this.selected < 0) this.select(delta > 0 ? 0 : n - 1);
    else this.select(this.selected + delta);
  }

  hasSelection(): boolean {
    return this.selected >= 0;
  }

  pickSelected(): void {
    if (this.selected >= 0) this.onPick(this.selected);
  }

  columnCount(): number {
    return this.buttons.length;
  }
}
