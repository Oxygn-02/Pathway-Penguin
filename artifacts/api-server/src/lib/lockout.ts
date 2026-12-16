import { clear, hit, peek } from "./throttle.js";

/**
 * Failure counter used to throttle brute-force attempts (logins, password-reset
 * requests). Stored in Postgres so every server instance sees the same counts.
 */
export interface Lockout {
  /** Seconds until the key may try again, or 0 if it is not locked. */
  retryAfter(key: string): Promise<number>;
  /** Record a failed attempt. */
  fail(key: string): Promise<void>;
  /** Clear a key (e.g. after a successful login). */
  reset(key: string): Promise<void>;
}

/** `name` keeps each lockout's keys apart in the shared table. */
export function createLockout(name: string, max: number, windowMs: number): Lockout {
  const k = (key: string) => `lock:${name}:${key}`;
  return {
    async retryAfter(key) {
      const p = await peek(k(key), windowMs);
      return p && p.count >= max ? p.secondsLeft : 0;
    },
    async fail(key) { await hit(k(key), windowMs); },
    async reset(key) { await clear(k(key)); },
  };
}
