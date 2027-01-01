// Límite de ritmo por conexión (E1-RNF-02): máximo 10 mensajes en cualquier ventana deslizante de 1000 ms.
// Usa tiempo real (performance.now) y NUNCA el reloj inyectado del juego; la función de tiempo
// es inyectable solo aquí, para poder probar el limitador sin esperas.

export const RATE_MAX_MESSAGES = 10;
export const RATE_WINDOW_MS = 1000;

export type NowFn = () => number;

export class RateLimiter {
  private readonly stamps: number[] = [];
  private readonly now: NowFn;

  constructor(now: NowFn = () => performance.now()) {
    this.now = now;
  }

  // true si el mensaje se puede procesar; false => responder rate_limited (sin cerrar la conexión).
  // Los mensajes rechazados no se registran, así no alargan la ventana.
  allow(): boolean {
    const t = this.now();
    const limit = t - RATE_WINDOW_MS;
    let drop = 0;
    while (drop < this.stamps.length && this.stamps[drop]! <= limit) drop++;
    if (drop > 0) this.stamps.splice(0, drop);
    if (this.stamps.length >= RATE_MAX_MESSAGES) return false;
    this.stamps.push(t);
    return true;
  }
}
