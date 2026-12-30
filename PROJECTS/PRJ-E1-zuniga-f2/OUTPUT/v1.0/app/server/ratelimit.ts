// Limite de tasa por conexion (E1-RNF-02, E1-TC-15).
// Ventana deslizante: maximo 10 mensajes en cualquier ventana de 1000 ms.
// Usa tiempo real (performance.now), nunca el reloj inyectado de reconexion.

export const RATE_LIMIT = 10;
export const RATE_WINDOW_MS = 1000;

export class RateLimiter {
  private readonly stamps: number[] = [];
  private readonly clock: () => number;
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(
    clock: () => number = () => performance.now(),
    limit: number = RATE_LIMIT,
    windowMs: number = RATE_WINDOW_MS,
  ) {
    this.clock = clock;
    this.limit = limit;
    this.windowMs = windowMs;
  }

  // true si el mensaje puede procesarse; false => responder rate_limited.
  // Los mensajes rechazados no se registran, asi la ventana se libera sola.
  allow(): boolean {
    const now = this.clock();
    const cutoff = now - this.windowMs;
    while (this.stamps.length > 0 && this.stamps[0] <= cutoff) this.stamps.shift();
    if (this.stamps.length >= this.limit) return false;
    this.stamps.push(now);
    return true;
  }
}
