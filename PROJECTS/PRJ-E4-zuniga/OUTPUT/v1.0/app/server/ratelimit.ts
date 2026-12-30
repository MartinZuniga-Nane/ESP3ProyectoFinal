// Per-connection sliding-window rate limiter. (Ex-E4-RNF-02)
// Uses real time (performance.now), never the injected game clock.

export const RATE_LIMIT_MESSAGES = 10;
export const RATE_LIMIT_WINDOW_MS = 1000;

export class RateLimiter {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly timeSource: () => number;
  private readonly stamps: number[] = [];

  // timeSource is overridable only so unit tests can be deterministic.
  constructor(
    limit: number = RATE_LIMIT_MESSAGES,
    windowMs: number = RATE_LIMIT_WINDOW_MS,
    timeSource: () => number = () => performance.now(),
  ) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.timeSource = timeSource;
  }

  // Returns true if the message may be processed; false means answer rate_limited.
  // Rejected messages are not recorded, so the connection recovers once the window slides.
  allow(): boolean {
    const now = this.timeSource();
    while (this.stamps.length > 0 && now - this.stamps[0] >= this.windowMs) {
      this.stamps.shift();
    }
    if (this.stamps.length >= this.limit) return false;
    this.stamps.push(now);
    return true;
  }
}
