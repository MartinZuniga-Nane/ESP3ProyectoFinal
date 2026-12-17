// Límite de tasa por conexión (E1-RNF-02): ventana deslizante.
// Usa tiempo real (performance.now), nunca el reloj inyectado de las sesiones.

export const RATE_LIMIT = 10;
export const RATE_WINDOW_MS = 1000;

export class RateLimiter {
  private readonly stamps: number[] = [];
  private readonly now: () => number;
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(
    now: () => number = () => performance.now(),
    limit: number = RATE_LIMIT,
    windowMs: number = RATE_WINDOW_MS,
  ) {
    this.now = now;
    this.limit = limit;
    this.windowMs = windowMs;
  }

  // true = mensaje permitido; false = excede el límite (responder rate_limited, no procesar,
  // no cerrar la conexión). Los mensajes rechazados no cuentan en la ventana.
  allow(): boolean {
    const t = this.now();
    const cutoff = t - this.windowMs;
    while (this.stamps.length > 0 && this.stamps[0] <= cutoff) this.stamps.shift();
    if (this.stamps.length >= this.limit) return false;
    this.stamps.push(t);
    return true;
  }
}
