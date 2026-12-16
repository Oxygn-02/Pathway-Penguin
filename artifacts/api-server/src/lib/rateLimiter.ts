import type { Request, Response, NextFunction } from "express";
import type { AuthUser } from "../middleware/auth.js";
import { hit } from "./throttle.js";

// ── Per-user AI rate limiting ────────────────────────────────────────────────
//
//  Fixed windows counted in Postgres (lib/throttle.ts), shared by all instances.
//  Limits are deliberately generous: generating questions for a full pathway
//  fires dozens of calls at once, and students revise heavily before exams.
//  They exist to stop a runaway script or abuse from burning the AI budget,
//  not to throttle normal use. Override with AI_LIMIT_PER_MINUTE / _HOUR / _DAY.
// ─────────────────────────────────────────────────────────────────────────────

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const LIMITS = {
  minute: envInt("AI_LIMIT_PER_MINUTE", 120),
  hour: envInt("AI_LIMIT_PER_HOUR", 1500),
  day: envInt("AI_LIMIT_PER_DAY", 6000),
};

export type CombinedCheck = "ok" | "minute_limit" | "hour_limit" | "day_limit";

/** Which limit, if any, these per-window counts (including this call) go over. */
export function decideLimit(counts: { minute: number; hour: number; day: number }): CombinedCheck {
  if (counts.minute > LIMITS.minute) return "minute_limit";
  if (counts.hour > LIMITS.hour) return "hour_limit";
  if (counts.day > LIMITS.day) return "day_limit";
  return "ok";
}

/** Record one call for the user in the shared counters, or report which limit has been hit. */
export async function checkCombinedUserLimits(userId: number): Promise<CombinedCheck> {
  const [minute, hour, day] = await Promise.all([
    hit(`ai:m:${userId}`, MINUTE),
    hit(`ai:h:${userId}`, HOUR),
    hit(`ai:d:${userId}`, DAY),
  ]);
  return decideLimit({ minute, hour, day });
}

const MESSAGES: Record<Exclude<CombinedCheck, "ok">, string> = {
  minute_limit: "You're going a bit fast — wait a minute and try again.",
  hour_limit: "You've used a lot of AI requests this hour — please try again a bit later.",
  day_limit: "You've reached today's AI request limit — please try again tomorrow.",
};

/** Express middleware: run after requireAuth on every AI route. */
export async function aiRateLimit(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = (req as any).user as AuthUser;
    const result = await checkCombinedUserLimits(userId);
    if (result !== "ok") {
      res.status(429).json({ error: MESSAGES[result] });
      return;
    }
    next();
  } catch (e) {
    next(e);
  }
}
