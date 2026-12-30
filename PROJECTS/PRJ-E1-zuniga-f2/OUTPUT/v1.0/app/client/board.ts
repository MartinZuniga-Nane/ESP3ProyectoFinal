// Tablero del cliente (E1-RF-10): dibuja el state autoritativo del servidor; no calcula reglas.
// Las dimensiones salen del state recibido (E1-RF-03), nunca de constantes fijas.
import type { Cell, ServerState } from './state.ts';

// Solo presentacion: se une con un trazo una fila de 4 o mas celdas alineadas de win_cells.
const MIN_LINE = 4;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
}

interface Prev {
  room: string;
  seq: number;
  board: string[];
}

export class BoardView {
  readonly root: HTMLElement;
  private readonly onDrop: (col: number) => void;
  private rows = 0;
  private cols = 0;
  private selected = 0;
  private buttons: HTMLButtonElement[] = [];
  private cells: HTMLElement[][] = [];
  private pieces: HTMLElement[][] = [];
  private prev: Prev | null = null;
  private winKey = '';

  constructor(root: HTMLElement, onDrop: (col: number) => void) {
    this.root = root;
    this.onDrop = onDrop;
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', 'Tablero de Cuatro en Línea');
    root.addEventListener('animationend', (ev: AnimationEvent) => {
      if (ev.target === root) root.classList.remove('shake');
    });
  }

  get columnCount(): number {
    return this.cols;
  }

  // Construye controles col-0..col-<ancho-1> y celdas cell-<fila>-<col> segun las dimensiones recibidas.
  private build(rows: number, cols: number): void {
    this.rows = rows;
    this.cols = cols;
    this.winKey = '';
    if (this.selected >= cols) this.selected = 0;
    this.root.replaceChildren();
    this.root.style.setProperty('--cols', String(cols));
    this.root.style.setProperty('--rows', String(rows));

    const controls = el('div', 'col-controls');
    this.buttons = [];
    for (let c = 0; c < cols; c++) {
      const b = el('button', 'col-btn');
      b.type = 'button';
      b.setAttribute('data-testid', 'col-' + c);
      b.setAttribute('aria-label', 'Soltar ficha en la columna ' + (c + 1));
      const ghost = el('span', 'ghost token');
      ghost.setAttribute('aria-hidden', 'true');
      const label = el('span', 'col-label');
      label.setAttribute('aria-hidden', 'true');
      label.textContent = String(c + 1);
      b.append(ghost, label);
      b.addEventListener('click', () => {
        this.selected = c;
        this.onDrop(c);
      });
      b.addEventListener('focus', () => {
        this.selected = c;
      });
      controls.append(b);
      this.buttons.push(b);
    }

    const grid = el('div', 'grid');
    this.cells = [];
    this.pieces = [];
    for (let r = 0; r < rows; r++) {
      const rowCells: HTMLElement[] = [];
      const rowPieces: HTMLElement[] = [];
      for (let c = 0; c < cols; c++) {
        const cell = el('div', 'cell');
        cell.setAttribute('data-testid', `cell-${r}-${c}`);
        cell.setAttribute('role', 'img');
        cell.dataset.color = '.';
        const hole = el('span', 'hole');
        const piece = el('span', 'piece token');
        piece.setAttribute('aria-hidden', 'true');
        cell.append(hole, piece);
        grid.append(cell);
        rowCells.push(cell);
        rowPieces.push(piece);
      }
      this.cells.push(rowCells);
      this.pieces.push(rowPieces);
    }
    const lines = el('div', 'win-lines');
    lines.setAttribute('aria-hidden', 'true');
    grid.append(lines);
    this.root.append(controls, grid);
  }

  // Aplica el state recibido de inmediato; la caida es solo CSS y no retrasa nada.
  render(state: ServerState): void {
    const rows = state.board.length;
    const cols = rows > 0 ? state.board[0].length : 0;
    if (rows !== this.rows || cols !== this.cols || this.cells.length !== rows) {
      this.build(rows, cols);
      this.prev = null;
    }
    const prev = this.prev;
    const sameRoom = prev !== null && prev.room === state.room;
    const changed = prev === null || !sameRoom || state.board.some((line, i) => line !== prev.board[i]);
    const animate = prev !== null && sameRoom && state.seq > prev.seq;
    const winSet = new Set(state.win_cells.map((p) => p[0] + ',' + p[1]));

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const ch = state.board[r].charAt(c);
        const color = ch === 'R' || ch === 'A' ? ch : '.';
        const cell = this.cells[r][c];
        const piece = this.pieces[r][c];
        if (cell.dataset.color !== color) cell.dataset.color = color;
        const name = color === 'R' ? 'rojo' : color === 'A' ? 'amarillo' : 'vacía';
        cell.setAttribute('aria-label', 'Fila ' + (r + 1) + ', columna ' + (c + 1) + ': ' + name);
        if (winSet.has(r + ',' + c)) cell.setAttribute('data-win', 'true');
        else cell.removeAttribute('data-win');

        if (changed) {
          const was = prev !== null ? (prev.board[r] ?? '').charAt(c) : color;
          if (animate && color !== '.' && was === '.') {
            piece.style.setProperty('--fall', String(r + 1));
            piece.classList.add('drop');
          } else {
            piece.classList.remove('drop');
          }
        }
      }
    }

    this.root.dataset.turn = state.turn ?? '';
    this.root.dataset.status = state.status;
    this.drawWin(state.win_cells);
    this.prev = { room: state.room, seq: state.seq, board: state.board.slice() };
  }

  // Linea fina brillante que une las celdas ganadoras (un trazo por fila alineada).
  private drawWin(cells: Cell[]): void {
    const key = cells.map((p) => p[0] + ',' + p[1]).join(';');
    if (key === this.winKey) return;
    this.winKey = key;
    const host = this.root.querySelector('.win-lines');
    if (host === null) return;
    host.replaceChildren();
    const set = new Set(cells.map((p) => p[0] + ',' + p[1]));
    const dirs: Cell[] = [[0, 1], [1, 0], [1, 1], [1, -1]];
    for (const [dr, dc] of dirs) {
      for (const [r, c] of cells) {
        if (set.has(r - dr + ',' + (c - dc))) continue;
        let len = 1;
        while (set.has(r + dr * len + ',' + (c + dc * len))) len++;
        if (len < MIN_LINE) continue;
        const seg = el('div', 'win-seg');
        seg.style.setProperty('--r', String(r));
        seg.style.setProperty('--c', String(c));
        seg.style.setProperty('--len', String((len - 1) * Math.hypot(dr, dc)));
        seg.style.setProperty('--ang', Math.atan2(dr, dc) + 'rad');
        host.append(seg);
      }
    }
  }

  // Sacudida breve ante un error del servidor.
  shake(): void {
    this.root.classList.remove('shake');
    void this.root.offsetWidth;
    this.root.classList.add('shake');
  }

  private select(col: number, focus: boolean): void {
    const c = Math.max(0, Math.min(this.cols - 1, col));
    this.selected = c;
    if (focus) this.buttons[c].focus({ preventScroll: true });
  }

  // Teclado: flechas eligen columna, numeros saltan (1..N; 0 va a la primera),
  // Enter o Espacio sueltan la ficha. Sobre un boton se deja actuar al boton nativo.
  handleKey(ev: KeyboardEvent): boolean {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || this.cols === 0) return false;
    const t = ev.target;
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return false;
    const k = ev.key;
    if (k === 'ArrowLeft' || k === 'ArrowRight') {
      this.select(this.selected + (k === 'ArrowLeft' ? -1 : 1), true);
      ev.preventDefault();
      return true;
    }
    if (k.length === 1 && k >= '0' && k <= '9') {
      const n = Number(k);
      const col = n === 0 ? 0 : n - 1;
      if (col >= this.cols) return false;
      this.select(col, true);
      ev.preventDefault();
      return true;
    }
    if (k === 'Enter' || k === ' ' || k === 'Spacebar') {
      if (t instanceof HTMLButtonElement || t instanceof HTMLAnchorElement) return false;
      this.onDrop(this.selected);
      ev.preventDefault();
      return true;
    }
    return false;
  }
}
