import { systemQuery } from "../db.js";

/**
 * Fixed-window counters kept in Postgres (table throttle_counters), so login
 * lockouts and AI rate limits are shared by every server instance. Needed on
 * Vercel, where each request can land on a different short-lived instance.
 */

/**
 * Adds one to `key` and returns the new count. The counter restarts at 1 once
 * `windowMs` has passed since its first hit.
 */
export async function hit(key: string, windowMs: number): Promise<number> {
  const { rows } = await systemQuery(
    `INSERT INTO throttle_counters AS t (key, count, first_at) VALUES ($1, 1, NOW())
     ON CONFLICT (key) DO UPDATE SET
       count    = CASE WHEN t.first_at < NOW() - make_interval(secs => $2::double precision / 1000) THEN 1 ELSE t.count + 1 END,
       first_at = CASE WHEN t.first_at < NOW() - make_interval(secs => $2::double precision / 1000) THEN NOW() ELSE t.first_at END
     RETURNING count`,
    [key, windowMs],
  );
  // Now and then, drop counters that ended more than a day ago.
  if (Math.random() < 0.01) {
    systemQuery("DELETE FROM throttle_counters WHERE first_at < NOW() - INTERVAL '2 days'").catch(() => {});
  }
  return rows[0].count as number;
}

/** Current count for `key` and seconds left in its window, or null if none is running. */
export async function peek(key: string, windowMs: number): Promise<{ count: number; secondsLeft: number } | null> {
  const { rows } = await systemQuery(
    `SELECT count,
            EXTRACT(EPOCH FROM (first_at + make_interval(secs => $2::double precision / 1000) - NOW())) AS left
       FROM throttle_counters WHERE key = $1`,
    [key, windowMs],
  );
  const r = rows[0];
  if (!r || Number(r.left) <= 0) return null;
  return { count: r.count, secondsLeft: Math.ceil(Number(r.left)) };
}

export async function clear(key: string): Promise<void> {
  await systemQuery("DELETE FROM throttle_counters WHERE key = $1", [key]);
}
