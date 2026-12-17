/**
 * Dive scoring. Everything that decides a student's marks, tier and depth lives here, so the
 * server can recompute it and nobody can post an invented score to the leaderboard.
 */

export const TIER_NAMES = ["Shallows", "Reef", "Deep", "Abyss"] as const;
export const TIER_MULTIPLIERS = [1, 1.3, 1.7, 2.2] as const;

/** A mark-scheme point needs this many attempts before its own miss rate sets its tier. */
export const MIN_ATTEMPTS_FOR_TIER = 30;
/** Until then a point counts as Reef (miss rate in the 45% to 69% band). */
export const DEFAULT_MISS_RATE = 0.55;

export const SHORT_SECONDS = 20;
export const LONG_SECONDS = 30;
/** Network and clock slack allowed when the server checks the client's reported time. */
export const TIME_GRACE_SECONDS = 3;
export const QUESTIONS_PER_DIVE = 7;

export interface MarkPoint {
  id: number;
  label: string;
  accept: string[];
  marks: number;
  missRate: number;
  attempts: number;
}

export interface MarkResult {
  marks: number;
  /** Points that earned marks, best first. */
  used: MarkPoint[];
  /** Every point the answer matched, including ones past the question's mark cap. */
  matched: MarkPoint[];
  /** 0 to 3, or -1 when nothing was hit. */
  tier: number;
}

/** 0 Shallows, 1 Reef, 2 Deep, 3 Abyss. */
export function tierFromMiss(miss: number): number {
  return miss < 0.45 ? 0 : miss < 0.7 ? 1 : miss < 0.88 ? 2 : 3;
}

/** The miss rate to use: the real one once there are enough attempts, otherwise Reef. */
export function effectiveMiss(p: Pick<MarkPoint, "missRate" | "attempts">): number {
  return p.attempts >= MIN_ATTEMPTS_FOR_TIER ? p.missRate : DEFAULT_MISS_RATE;
}

export function pointTier(p: Pick<MarkPoint, "missRate" | "attempts">): number {
  return tierFromMiss(effectiveMiss(p));
}

export function timeLimit(isLong: boolean): number {
  return isLong ? LONG_SECONDS : SHORT_SECONDS;
}

/** Lower-case, tidy superscript two, collapse spaces; `noSpaces` is for maths answers. */
export function normaliseAnswer(raw: string, noSpaces: boolean): string {
  let t = String(raw ?? "").toLowerCase().replace(/²/g, "^2").replace(/\s+/g, " ").trim();
  // A full stop or similar at the very end ("26.", "7!") is never part of the answer.
  t = t.replace(/[.!\s]+$/, "");
  return noSpaces ? t.replace(/\s/g, "") : t;
}

/** Cap on how much of an answer is read. Patterns never need more. */
const MAX_ANSWER_CHARS = 300;

function matches(pattern: string, answer: string): boolean {
  try {
    return new RegExp(pattern).test(answer);
  } catch {
    return false; // a bad pattern in the bank must never take the game down
  }
}

/**
 * Keyword marking: a point is hit when any of its patterns matches. Best points count first,
 * and the total is capped at the question's marks.
 */
export function markAnswer(
  question: { marks: number; noSpaces: boolean },
  points: MarkPoint[],
  rawAnswer: string,
): MarkResult {
  const answer = normaliseAnswer(String(rawAnswer ?? "").slice(0, MAX_ANSWER_CHARS), question.noSpaces);
  if (!answer) return { marks: 0, used: [], matched: [], tier: -1 };

  const hits = points.filter((p) => p.accept.some((re) => matches(re, answer)));
  hits.sort((a, b) => b.marks - a.marks || pointTier(b) - pointTier(a));

  let marks = 0;
  const used: MarkPoint[] = [];
  for (const p of hits) {
    if (marks >= question.marks) break;
    marks = Math.min(question.marks, marks + p.marks);
    used.push(p);
    if (p.marks >= question.marks) break;
  }
  return { marks, used, matched: hits, tier: used.length ? Math.max(...used.map(pointTier)) : -1 };
}

/** Metres gained: marks x 100 x (0.5 + speed) x tier multiplier. Speed is the fraction of time left. */
export function depthGain(marks: number, tier: number, seconds: number, limit: number): number {
  if (marks <= 0 || tier < 0) return 0;
  const speed = Math.min(1, Math.max(0, 1 - seconds / limit));
  return Math.round(marks * 100 * (0.5 + speed) * TIER_MULTIPLIERS[tier]);
}

/**
 * The time to score. The client reports how long it showed the question; the server also knows
 * how long ago it was told the question appeared. The larger of the two wins (so a script cannot
 * claim to be fast), less a little slack for the network. Returns null when time has run out.
 */
export function scoredSeconds(
  clientSeconds: unknown,
  serverElapsedSeconds: number | null,
  limit: number,
): number | null {
  const client = typeof clientSeconds === "number" && Number.isFinite(clientSeconds) ? Math.max(0, clientSeconds) : limit;
  const server = serverElapsedSeconds === null ? limit : Math.max(0, serverElapsedSeconds - TIME_GRACE_SECONDS);
  const secs = Math.max(client, server);
  if (secs > limit + TIME_GRACE_SECONDS) return null;
  return Math.min(limit, secs);
}

/** ISO-style Monday start of the week, in UK time, used for "this week". SQL does the real work. */
export const WEEK_START_SQL = "date_trunc('week', NOW() AT TIME ZONE 'Europe/London')";
