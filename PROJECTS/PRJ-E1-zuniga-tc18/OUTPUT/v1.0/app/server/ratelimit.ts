// E1-RNF-02 (clarify D-08): límite de tasa por conexión con ventana deslizante.
// Como máximo `limit` mensajes aceptados en cualquier intervalo de `windowMs`.
// Usa tiempo real (performance.now), nunca el reloj inyectado del dominio.

export const RATE_LIMIT = 10;
export const RATE_WINDOW_MS = 1000;

export interface Limiter {
  /** true: procesar el mensaje. false: responder rate_limited, no procesar y mantener el socket abierto. */
  allow(): boolean;
}

export function createLimiter(
  limit: number = RATE_LIMIT,
  windowMs: number = RATE_WINDOW_MS,
  now: () => number = () => performance.now(),
): Limiter {
  // Instantes (ascendentes) de los mensajes aceptados dentro de la ventana actual.
  const stamps: number[] = [];
  return {
    allow(): boolean {
      const t = now();
      while (stamps.length > 0 && t - stamps[0] >= windowMs) stamps.shift();
      // El exceso no se registra: un mensaje rechazado no alarga la ventana.
      if (stamps.length >= limit) return false;
      stamps.push(t);
      return true;
    },
  };
}
