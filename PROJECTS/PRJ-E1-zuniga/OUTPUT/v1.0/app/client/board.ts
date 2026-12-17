// Tablero (E1-RF-03, E1-RF-05, E1-RF-10): pinta el último state autoritativo del servidor.
// Filas y columnas salen de state.board (nunca de literales); las celdas ganadoras, de win_cells.
// Aquí no hay reglas: no se decide si una jugada vale ni dónde cae la ficha (lo dice el servidor).
// Todo el DOM se crea con createElement y textContent; ninguna cadena se interpreta como marcado.
import { COLOR_NAME, boardCols, boardRows, cellAt, isWinCell } from './state.ts';
import type { Color, StateMessage } from './state.ts';

// game_ui (Motion): nombres de las animaciones de app.css. La duración (≈ 420 ms) vive en --drop-ms.
const DROP_ANIMATION = 'piece-drop';
const SHAKE_ANIMATION = 'board-shake';
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

export interface BoardElements {
  board: HTMLElement;
  columns: HTMLElement;
}

export interface BoardOptions {
  // Color de la ficha fantasma sobre las columnas (solo en el turno propio); null si no aplica.
  ghost: Color | null;
}

export interface BoardView {
  render(state: StateMessage, options: BoardOptions): void;
  clear(): void;
  columnCount(): number;
  selected(): number;
  select(col: number, focus: boolean): void;
  focusSelected(): void;
  dropSelected(): void;
  shake(): void;
}

interface Previous {
  room: string;
  seq: number;
  board: string[];
}

function asColor(value: string): Color | null {
  return value === 'R' || value === 'A' ? value : null;
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches;
}

// Reinicia una animación CSS: quita la clase, fuerza un reflow y la vuelve a poner.
function restartClass(node: HTMLElement, name: string): void {
  node.classList.remove(name);
  void node.offsetWidth;
  node.classList.add(name);
}

// game_ui (accesibilidad): cada celda nombra su contenido; el color nunca es la única señal.
function cellLabel(row: number, col: number, color: Color | null, win: boolean): string {
  const content = color === null ? 'vacía' : 'ficha ' + COLOR_NAME[color].toLowerCase();
  return 'Fila ' + (row + 1) + ', columna ' + (col + 1) + ': ' + content + (win ? ', ganadora' : '');
}

export function createBoardView(elements: BoardElements, onDrop: (col: number) => void): BoardView {
  const { board, columns } = elements;
  let rows = 0;
  let cols = 0;
  let cells: HTMLElement[][] = [];
  let pieces: HTMLElement[][] = [];
  let buttons: HTMLButtonElement[] = [];
  let previous: Previous | null = null;
  let selectedCol = 0;

  function clamp(col: number): number {
    if (cols === 0) return 0;
    return Math.min(cols - 1, Math.max(0, Math.trunc(col)));
  }

  // Teclado (game_ui): tabindex itinerante, solo la columna seleccionada es tabulable.
  function applySelection(): void {
    buttons.forEach((button, index) => {
      const on = index === selectedCol;
      button.tabIndex = on ? 0 : -1;
      button.classList.toggle('is-selected', on);
    });
    for (const line of cells) {
      line.forEach((cell, index) => cell.classList.toggle('in-selected-col', index === selectedCol));
    }
  }

  function setSelected(col: number): void {
    selectedCol = clamp(col);
    applySelection();
  }

  // El cliente solo pide la jugada; el servidor la valida y contesta con state o error (E1-RF-04).
  function drop(col: number): void {
    setSelected(col);
    if (cols > 0) onDrop(selectedCol);
  }

  // E1-RF-10: un control por columna, col-0 … col-<n-1>.
  function columnButton(col: number): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'col-btn';
    button.setAttribute('data-testid', 'col-' + col);
    button.dataset.col = String(col);
    button.setAttribute('aria-label', 'Soltar ficha en la columna ' + (col + 1));
    const label = document.createElement('span');
    label.className = 'col-num';
    label.setAttribute('aria-hidden', 'true');
    label.textContent = String(col + 1);
    const ghost = document.createElement('span');
    ghost.className = 'ghost';
    ghost.setAttribute('aria-hidden', 'true');
    button.append(label, ghost);
    button.addEventListener('click', () => drop(col));
    button.addEventListener('focus', () => setSelected(col));
    return button;
  }

  // E1-RF-03: rejilla rows × cols derivada de state.board; cada celda es cell-<fila>-<col>.
  function build(nextRows: number, nextCols: number): void {
    rows = nextRows;
    cols = nextCols;
    for (const node of [board, columns]) {
      node.style.setProperty('--cols', String(cols));
      node.style.setProperty('--rows', String(rows));
    }
    buttons = Array.from({ length: cols }, (_, col) => columnButton(col));
    columns.replaceChildren(...buttons);
    cells = [];
    pieces = [];
    const lines: HTMLElement[] = [];
    for (let row = 0; row < rows; row++) {
      const line = document.createElement('div');
      line.className = 'board-row';
      line.setAttribute('role', 'row');
      const rowCells: HTMLElement[] = [];
      const rowPieces: HTMLElement[] = [];
      for (let col = 0; col < cols; col++) {
        const cell = document.createElement('div');
        cell.className = 'cell';
        cell.setAttribute('role', 'gridcell');
        cell.setAttribute('data-testid', 'cell-' + row + '-' + col);
        cell.dataset.row = String(row);
        cell.dataset.col = String(col);
        cell.dataset.cell = 'empty';
        const piece = document.createElement('span');
        piece.className = 'piece';
        piece.setAttribute('aria-hidden', 'true');
        cell.append(piece);
        cell.addEventListener('click', () => drop(col));
        line.append(cell);
        rowCells.push(cell);
        rowPieces.push(piece);
      }
      cells.push(rowCells);
      pieces.push(rowPieces);
      lines.push(line);
    }
    board.replaceChildren(...lines);
    board.setAttribute('aria-label', 'Tablero de ' + rows + ' filas por ' + cols + ' columnas');
    selectedCol = clamp(selectedCol);
    applySelection();
  }

  // Las animaciones terminan solas; se escuchan una vez, delegadas en el tablero.
  board.addEventListener('animationend', (event: AnimationEvent) => {
    const target = event.target;
    if (event.animationName === SHAKE_ANIMATION && target === board) board.classList.remove('shake');
    if (event.animationName === DROP_ANIMATION && target instanceof HTMLElement) {
      target.classList.remove('dropping');
    }
  });

  return {
    // El estado se aplica entero y al instante; la caída es una clase CSS que no retrasa nada.
    render(state: StateMessage, options: BoardOptions): void {
      const nextRows = boardRows(state);
      const nextCols = boardCols(state);
      if (nextRows !== rows || nextCols !== cols) {
        build(nextRows, nextCols);
        previous = null;
      }
      const prior = previous;
      // Solo se anima la ficha nueva de la jugada siguiente (seq + 1) en la misma sala.
      const animate =
        prior !== null && prior.room === state.room && state.seq === prior.seq + 1 && !prefersReducedMotion();
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const color = asColor(cellAt(state, row, col));
          const win = isWinCell(state, row, col);
          const cell = cells[row][col];
          cell.dataset.cell = color ?? 'empty';
          // E1-RF-10: data-win='true' en cada celda de win_cells, y solo en ellas.
          if (win) cell.setAttribute('data-win', 'true');
          else cell.removeAttribute('data-win');
          cell.setAttribute('aria-label', cellLabel(row, col, color, win));
          if (animate && prior !== null && color !== null) {
            const before = prior.board[row];
            if (before !== undefined && asColor(before.charAt(col)) === null) {
              const piece = pieces[row][col];
              piece.style.setProperty('--drop-rows', String(row + 1));
              restartClass(piece, 'dropping');
            }
          }
        }
      }
      board.setAttribute('data-seq', String(state.seq));
      board.dataset.status = state.status;
      if (options.ghost === null) delete columns.dataset.ghost;
      else columns.dataset.ghost = options.ghost;
      previous = { room: state.room, seq: state.seq, board: state.board.slice() };
    },
    clear(): void {
      rows = 0;
      cols = 0;
      cells = [];
      pieces = [];
      buttons = [];
      previous = null;
      selectedCol = 0;
      board.replaceChildren();
      columns.replaceChildren();
      board.setAttribute('data-seq', '0');
      delete board.dataset.status;
      delete columns.dataset.ghost;
    },
    columnCount(): number {
      return cols;
    },
    selected(): number {
      return selectedCol;
    },
    select(col: number, focus: boolean): void {
      setSelected(col);
      if (focus) buttons[selectedCol]?.focus();
    },
    focusSelected(): void {
      buttons[selectedCol]?.focus();
    },
    dropSelected(): void {
      drop(selectedCol);
    },
    // game_ui (Motion): sacudida corta ante un error de jugada del servidor.
    shake(): void {
      if (!prefersReducedMotion()) restartClass(board, 'shake');
    },
  };
}
