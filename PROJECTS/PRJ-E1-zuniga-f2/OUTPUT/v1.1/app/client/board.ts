// Tablero del cliente (E1-RF-10, E1-RF-05). Solo dibuja el state autoritativo del servidor:
// no calcula jugadas, turnos ni victorias. Las dimensiones salen del propio state (nada fijo aquí).
import type { CellPos, GameStateMsg } from './state.ts';
import { boardSize } from './state.ts';

// Umbral solo de presentación: longitud mínima de un tramo de win_cells para dibujarle la línea brillante.
const MIN_LINE = 4;
const DIRECTIONS: CellPos[] = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];
const COLOR_LABEL: Record<string, string> = { R: 'rojo', A: 'amarillo', '.': 'vacía' };

export interface BoardOptions {
  // Petición de soltar ficha en una columna; el servidor decide si es válida.
  onDrop(col: number): void;
}

export class BoardView {
  private readonly root: HTMLElement;
  private readonly onDrop: (col: number) => void;
  private rows = 0;
  private cols = 0;
  private selCol = 0;
  private controls: HTMLButtonElement[] = [];
  private cells: HTMLElement[][] = [];
  private pieces: HTMLElement[][] = [];
  private lineLayer: HTMLElement | null = null;
  private prev: GameStateMsg | null = null;
  private shakeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(root: HTMLElement, opts: BoardOptions) {
    this.root = root;
    this.onDrop = opts.onDrop;

    // Delegación: cualquier control o celda lleva data-col.
    root.addEventListener('click', (ev: Event) => {
      const col = this.colOf(ev.target);
      if (col === null) return;
      this.select(col, false);
      this.onDrop(col);
    });
    root.addEventListener('pointerover', (ev: Event) => {
      const col = this.colOf(ev.target);
      if (col !== null) this.select(col, false);
    });
    root.addEventListener('focusin', (ev: Event) => {
      const col = this.colOf(ev.target);
      if (col !== null) this.select(col, false);
    });
  }

  get selected(): number {
    return this.selCol;
  }

  private colOf(target: EventTarget | null): number | null {
    if (!(target instanceof Element)) return null;
    const holder = target.closest('[data-col]');
    if (!(holder instanceof HTMLElement)) return null;
    const col = Number(holder.dataset.col);
    return Number.isInteger(col) ? col : null;
  }

  // Columna elegida (ficha fantasma). focus=true mueve también el foco del teclado.
  select(col: number, focus = false): void {
    if (this.cols === 0) return;
    const c = Math.max(0, Math.min(this.cols - 1, col));
    this.selCol = c;
    this.controls.forEach((b, i) => {
      b.dataset.selected = i === c ? 'true' : 'false';
    });
    if (focus) this.controls[c]?.focus({ preventScroll: true });
  }

  // Teclado: ←/→ eligen columna, Enter o Espacio sueltan la ficha, 1..N saltan a la columna N.
  // Devuelve true si la tecla se ha consumido.
  handleKey(ev: KeyboardEvent): boolean {
    if (this.cols === 0 || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
    switch (ev.key) {
      case 'ArrowLeft':
        this.select(this.selCol - 1, true);
        return true;
      case 'ArrowRight':
        this.select(this.selCol + 1, true);
        return true;
      case 'Enter':
      case ' ':
      case 'Spacebar':
        if (!ev.repeat) this.onDrop(this.selCol);
        return true;
      default:
        if (/^[0-9]$/.test(ev.key)) {
          const n = Number(ev.key);
          if (n >= 1 && n <= this.cols) {
            this.select(n - 1, true);
            return true;
          }
        }
        return false;
    }
  }

  // Sacudida breve del tablero ante un error del servidor.
  shake(): void {
    this.root.classList.remove('shake');
    void this.root.offsetWidth;
    this.root.classList.add('shake');
    if (this.shakeTimer !== null) clearTimeout(this.shakeTimer);
    this.shakeTimer = setTimeout(() => {
      this.root.classList.remove('shake');
      this.shakeTimer = null;
    }, 400);
  }

  // Aplica el state de inmediato; las animaciones son solo CSS y no retrasan nada.
  render(state: GameStateMsg): void {
    const { rows, cols } = boardSize(state);
    if (rows === 0 || cols === 0) return;
    if (rows !== this.rows || cols !== this.cols) this.build(rows, cols);

    const prev = this.prev;
    const animate = prev !== null && prev.room === state.room && state.seq > prev.seq && prev.board.length === rows;

    this.root.dataset.seq = String(state.seq);
    this.root.dataset.turn = state.turn ?? '';
    this.root.dataset.status = state.status;

    const win = new Set(state.win_cells.map((p) => p[0] + ',' + p[1]));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const ch = state.board[r]![c]!;
        const cell = this.cells[r]![c]!;
        const piece = this.pieces[r]![c]!;
        const before = animate && prev ? prev.board[r]![c]! : ch;
        cell.dataset.cell = ch;
        cell.setAttribute(
          'aria-label',
          'Fila ' + (r + 1) + ', columna ' + (c + 1) + ': ' + (COLOR_LABEL[ch] ?? ch),
        );
        piece.dataset.color = ch;
        if (ch === '.') {
          piece.classList.remove('drop');
        } else if (animate && before === '.') {
          // Ficha nueva: cae desde arriba del tablero (r + 1 celdas).
          piece.style.setProperty('--fall', String(r + 1));
          piece.classList.remove('drop');
          void piece.offsetWidth;
          piece.classList.add('drop');
        }
        if (win.has(r + ',' + c)) cell.setAttribute('data-win', 'true');
        else cell.removeAttribute('data-win');
      }
    }
    this.drawLines(state.win_cells);
    this.prev = state;
  }

  private build(rows: number, cols: number): void {
    this.rows = rows;
    this.cols = cols;
    this.controls = [];
    this.cells = [];
    this.pieces = [];

    const ctl = document.createElement('div');
    ctl.className = 'col-controls';
    ctl.style.setProperty('--cols', String(cols));
    for (let c = 0; c < cols; c++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'col-btn';
      btn.setAttribute('data-testid', 'col-' + c);
      btn.dataset.col = String(c);
      btn.dataset.selected = 'false';
      btn.setAttribute('aria-label', 'Soltar ficha en la columna ' + (c + 1));
      const ghost = document.createElement('span');
      ghost.className = 'ghost';
      ghost.setAttribute('aria-hidden', 'true');
      btn.append(ghost);
      ctl.append(btn);
      this.controls.push(btn);
    }

    const frame = document.createElement('div');
    frame.className = 'board-frame';
    const grid = document.createElement('div');
    grid.className = 'cells';
    grid.style.setProperty('--cols', String(cols));
    grid.style.setProperty('--rows', String(rows));
    for (let r = 0; r < rows; r++) {
      const rowCells: HTMLElement[] = [];
      const rowPieces: HTMLElement[] = [];
      for (let c = 0; c < cols; c++) {
        const cell = document.createElement('div');
        cell.className = 'cell';
        cell.setAttribute('data-testid', 'cell-' + r + '-' + c);
        cell.setAttribute('role', 'img');
        cell.dataset.col = String(c);
        cell.dataset.cell = '.';
        const piece = document.createElement('span');
        piece.className = 'piece';
        piece.dataset.color = '.';
        cell.append(piece);
        grid.append(cell);
        rowCells.push(cell);
        rowPieces.push(piece);
      }
      this.cells.push(rowCells);
      this.pieces.push(rowPieces);
    }
    const layer = document.createElement('div');
    layer.className = 'win-lines';
    layer.setAttribute('aria-hidden', 'true');
    grid.append(layer);
    this.lineLayer = layer;
    frame.append(grid);

    this.root.replaceChildren(ctl, frame);
    this.select(Math.floor((cols - 1) / 2), false);
  }

  // Línea fina brillante sobre cada tramo ganador. Solo usa las celdas que manda el servidor.
  private drawLines(cells: CellPos[]): void {
    const layer = this.lineLayer;
    if (!layer) return;
    layer.replaceChildren();
    if (cells.length === 0) return;
    const set = new Set(cells.map((p) => p[0] + ',' + p[1]));
    for (const [dr, dc] of DIRECTIONS) {
      for (const [r, c] of cells) {
        if (set.has(r - dr + ',' + (c - dc))) continue;
        let er = r;
        let ec = c;
        let len = 1;
        while (set.has(er + dr + ',' + (ec + dc))) {
          er += dr;
          ec += dc;
          len++;
        }
        if (len >= MIN_LINE) layer.append(this.makeLine([r, c], [er, ec]));
      }
    }
  }

  private makeLine(a: CellPos, b: CellPos): HTMLElement {
    const dr = b[0] - a[0];
    const dc = b[1] - a[1];
    const length = Math.hypot(dr, dc);
    const angle = (Math.atan2(dr, dc) * 180) / Math.PI;
    const line = document.createElement('div');
    line.className = 'win-line';
    line.style.left = ((a[1] + 0.5) / this.cols) * 100 + '%';
    line.style.top = ((a[0] + 0.5) / this.rows) * 100 + '%';
    line.style.width = (length / this.cols) * 100 + '%';
    line.style.transform = 'rotate(' + angle + 'deg)';
    return line;
  }
}
