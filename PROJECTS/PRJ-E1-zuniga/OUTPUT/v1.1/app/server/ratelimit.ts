// E1-RNF-02: per-connection sliding-window rate limiter (10 messages per 1000 ms).
// Uses real time (performance.now), never the injected game clock.

export const RATE_LIMIT_MESSAGES = 10;
export const RATE_LIMIT_WINDOW_MS = 1000;

export class RateLimiter {
  private readonly stamps: number[] = [];
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly clock: () => number;

  // The time source is overridable only so tests can be deterministic.
  constructor(
    clock: () => number = () => performance.now(),
    limit: number = RATE_LIMIT_MESSAGES,
    windowMs: number = RATE_LIMIT_WINDOW_MS,
  ) {
    this.clock = clock;
    this.limit = limit;
    this.windowMs = windowMs;
  }

  // Returns true if the message may be processed; false means answer `rate_limited`.
  // Rejected messages are not recorded, so the connection recovers once the window slides.
  allow(): boolean {
    const now = this.clock();
    const threshold = now - this.windowMs;
    while (this.stamps.length > 0 && this.stamps[0] <= threshold) this.stamps.shift();
    if (this.stamps.length >= this.limit) return false;
    this.stamps.push(now);
    return true;
  }
}
