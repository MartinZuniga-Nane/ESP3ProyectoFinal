// E1-RNF-02: limitador de tasa por conexión con ventana deslizante.
// Usa tiempo real (performance.now), nunca el reloj inyectado de reconexión (D-07).
// No cierra nada: solo responde si el mensaje puede procesarse.

export const RATE_LIMIT_MAX = 10;
export const RATE_LIMIT_WINDOW_MS = 1000;

export type TimeSource = () => number;

export interface Limiter {
  // true si el mensaje se procesa; false si excede el límite (→ rate_limited).
  allow(): boolean;
}

const realTime: TimeSource = () => performance.now();

// Como máximo `max` mensajes aceptados en cualquier ventana de `windowMs` ms.
// Guarda en un buffer circular las marcas de los últimos `max` mensajes aceptados;
// los rechazados no ocupan hueco. `now` solo se sustituye en pruebas unitarias.
export function createLimiter(
  max: number = RATE_LIMIT_MAX,
  windowMs: number = RATE_LIMIT_WINDOW_MS,
  now: TimeSource = realTime,
): Limiter {
  if (!Number.isInteger(max) || max < 1) throw new RangeError('max debe ser un entero ≥ 1');
  if (!Number.isFinite(windowMs) || windowMs <= 0) throw new RangeError('windowMs debe ser > 0');
  const stamps: number[] = [];
  let oldest = 0;
  return {
    allow(): boolean {
      const t = now();
      if (stamps.length < max) {
        stamps.push(t);
        return true;
      }
      // El hueco más antiguo sale de la ventana: se reutiliza para este mensaje.
      if (t - stamps[oldest] >= windowMs) {
        stamps[oldest] = t;
        oldest = (oldest + 1) % max;
        return true;
      }
      return false;
    },
  };
}
