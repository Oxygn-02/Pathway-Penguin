import { Router, type IRouter, type Request, type Response } from "express";
import { timingSafeEqual } from "node:crypto";
import { query, systemQuery } from "../db.js";
import { serverError } from "../lib/http.js";
import { requireAuth, type AuthUser } from "../middleware/auth.js";
import { hit } from "../lib/throttle.js";
import {
  QUESTIONS_PER_DIVE, TIER_NAMES, WEEK_START_SQL, DEFAULT_MISS_RATE, MIN_ATTEMPTS_FOR_TIER,
  depthGain, markAnswer, pointTier, scoredSeconds, timeLimit, type MarkPoint,
} from "../lib/dive/scoring.js";

const router: IRouter = Router();

const LEADERBOARD_TOP_N = 5;
const MAX_ANSWER_LENGTH = 300;

/** Start of this week (Monday, UK time) as a timestamptz. */
const WEEK_START = `(${WEEK_START_SQL} AT TIME ZONE 'Europe/London')`;

function toPoint(r: any): MarkPoint {
  return { id: r.id, label: r.label, accept: r.accept ?? [], marks: r.marks, missRate: r.miss_rate, attempts: r.attempts };
}

/** What the student may see about a point after answering. Miss rates show once there is enough data. */
function pointView(p: MarkPoint, matchedIds: Set<number>) {
  return {
    id: p.id,
    label: p.label,
    marks: p.marks,
    tier: pointTier(p),
    missPct: p.attempts >= MIN_ATTEMPTS_FOR_TIER ? Math.round(p.missRate * 100) : null,
    hit: matchedIds.has(p.id),
  };
}

function intParam(v: unknown): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n < 2_000_000_000 ? n : null;
}

/* ── GET /api/dive/papers ── papers a student can dive into ── */
router.get("/dive/papers", requireAuth, async (req: Request, res: Response) => {
  try {
    const { userId } = (req as any).user as AuthUser;
    const me = (await query("SELECT year_group FROM users WHERE id = $1", [userId])).rows[0];
    const { rows } = await systemQuery(
      `SELECT p.id, p.subject, p.name, p.board, COUNT(q.id)::int AS question_count
         FROM dive_papers p JOIN dive_questions q ON q.paper_id = p.id
        WHERE p.active GROUP BY p.id ORDER BY p.subject, p.name`,
    );
    res.json({
      yearGroup: me?.year_group ?? null,
      papers: rows.map((r) => ({
        id: r.id, subject: r.subject, name: r.name, board: r.board,
        questions: Math.min(QUESTIONS_PER_DIVE, r.question_count),
      })),
    });
  } catch (e) { serverError(res, e, "dive papers"); }
});

/* ── POST /api/dive/start { paperId } ── */
router.post("/dive/start", requireAuth, async (req: Request, res: Response) => {
  try {
    const { userId } = (req as any).user as AuthUser;
    const paperId = intParam(req.body?.paperId);
    if (paperId === null) { res.status(400).json({ error: "Pick a paper to dive into." }); return; }
    if ((await hit(`dive:start:${userId}`, 60 * 60_000)) > 40) {
      res.status(429).json({ error: "That's a lot of dives. Take a breather and come back soon." });
      return;
    }
    const paper = (await systemQuery("SELECT id, subject FROM dive_papers WHERE id = $1 AND active", [paperId])).rows[0];
    if (!paper) { res.status(404).json({ error: "That paper isn't available." }); return; }

    const qs = (await systemQuery(
      `SELECT id, question_text, marks, is_long FROM dive_questions
        WHERE paper_id = $1 ORDER BY random() LIMIT ${QUESTIONS_PER_DIVE}`,
      [paperId],
    )).rows;
    if (qs.length === 0) { res.status(404).json({ error: "That paper has no questions yet." }); return; }

    const maxMarks = qs.reduce((a, q) => a + q.marks, 0);
    const dive = (await query(
      `INSERT INTO dives (user_id, paper_id, question_ids, subject, max_marks)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [userId, paperId, qs.map((q) => q.id), paper.subject, maxMarks],
    )).rows[0];

    res.json({
      diveId: dive.id,
      questions: qs.map((q) => ({
        id: q.id, text: q.question_text, marks: q.marks, long: q.is_long, seconds: timeLimit(q.is_long),
      })),
    });
  } catch (e) { serverError(res, e, "dive start"); }
});

/* ── POST /api/dive/:id/shown { position } ── the question is on screen: starts the server's clock ── */
router.post("/dive/:id/shown", requireAuth, async (req: Request, res: Response) => {
  try {
    const { userId } = (req as any).user as AuthUser;
    const id = intParam(req.params.id), position = intParam(req.body?.position);
    if (id === null || position === null) { res.status(400).json({ error: "Invalid request." }); return; }
    // Only the question the student is actually up to, and only the first time it is reported.
    await systemQuery(
      `UPDATE dives d SET shown_at = NOW(), shown_pos = $3
        WHERE d.id = $1 AND d.user_id = $2 AND d.finished_at IS NULL
          AND d.shown_pos IS DISTINCT FROM $3
          AND $3 = (SELECT COUNT(*) FROM dive_answers a WHERE a.dive_id = d.id)`,
      [id, userId, position],
    );
    res.json({ ok: true });
  } catch (e) { serverError(res, e, "dive shown"); }
});

/* ── POST /api/dive/:id/answer { position, answer, seconds } ── marks one answer on the server ── */
router.post("/dive/:id/answer", requireAuth, async (req: Request, res: Response) => {
  try {
    const { userId } = (req as any).user as AuthUser;
    const id = intParam(req.params.id), position = intParam(req.body?.position);
    if (id === null || position === null) { res.status(400).json({ error: "Invalid request." }); return; }
    if ((await hit(`dive:ans:${userId}`, 60_000)) > 60) {
      res.status(429).json({ error: "You're going a bit fast. Wait a moment and try again." });
      return;
    }
    const answerText = typeof req.body?.answer === "string" ? req.body.answer.trim().slice(0, MAX_ANSWER_LENGTH) : "";

    const dive = (await query("SELECT * FROM dives WHERE id = $1", [id])).rows[0];
    if (!dive || dive.finished_at) { res.status(404).json({ error: "That dive isn't open any more." }); return; }

    const done = (await query("SELECT COUNT(*)::int AS n FROM dive_answers WHERE dive_id = $1", [id])).rows[0].n as number;
    if (position !== done || position >= dive.question_ids.length) {
      res.status(409).json({ error: "That question has already been answered." });
      return;
    }

    const qid = dive.question_ids[position] as number;
    const question = (await systemQuery("SELECT id, marks, is_long, no_spaces FROM dive_questions WHERE id = $1", [qid])).rows[0];
    const points = (await systemQuery("SELECT id, label, accept, marks, miss_rate, attempts FROM mark_points WHERE question_id = $1 ORDER BY id", [qid])).rows.map(toPoint);

    const limit = timeLimit(question.is_long);
    const elapsed = dive.shown_pos === position && dive.shown_at
      ? (Date.now() - new Date(dive.shown_at).getTime()) / 1000
      : null;
    // `expired` is sent when the on-screen timer ran out: running out of time scores nothing.
    const seconds = req.body?.expired === true ? null : scoredSeconds(req.body?.seconds, elapsed, limit);

    // Out of time: nothing scores, whatever was typed.
    const result = seconds === null
      ? { marks: 0, used: [] as MarkPoint[], matched: [] as MarkPoint[], tier: -1 }
      : markAnswer({ marks: question.marks, noSpaces: question.no_spaces }, points, answerText);
    const secs = seconds ?? limit;
    const gain = depthGain(result.marks, result.tier, secs, limit);

    let ans;
    try {
      ans = (await query(
        `INSERT INTO dive_answers (dive_id, user_id, question_id, position, answer_text, marks, max_marks, points_hit, tier, seconds, gain_m)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [id, userId, qid, position, answerText, result.marks, question.marks, result.matched.map((p) => p.id), result.tier, secs, gain],
      )).rows[0];
    } catch (e: any) {
      if (e?.code === "23505") { res.status(409).json({ error: "That question has already been answered." }); return; }
      throw e;
    }

    const totals = (await query(
      "SELECT COALESCE(SUM(marks),0)::int AS marks, COALESCE(SUM(gain_m),0)::int AS depth FROM dive_answers WHERE dive_id = $1", [id],
    )).rows[0];
    const finished = position + 1 >= dive.question_ids.length;
    if (finished) {
      await systemQuery(
        "UPDATE dives SET finished_at = NOW(), total_marks = $2, depth_m = $3 WHERE id = $1 AND finished_at IS NULL",
        [id, totals.marks, totals.depth],
      );
    }

    const matchedIds = new Set(result.matched.map((p) => p.id));
    res.json({
      answerId: ans.id,
      position,
      answer: answerText,
      timedOut: seconds === null,
      marks: result.marks,
      maxMarks: question.marks,
      tier: result.tier,
      tierName: result.tier >= 0 ? TIER_NAMES[result.tier] : null,
      gainM: gain,
      seconds: Math.round(secs * 10) / 10,
      totalMarks: totals.marks,
      depthM: totals.depth,
      points: points.map((p) => pointView(p, matchedIds)),
      finished,
    });
  } catch (e) { serverError(res, e, "dive answer"); }
});

/* ── POST /api/dive/answers/:id/challenge ── flag a mark for review ── */
router.post("/dive/answers/:id/challenge", requireAuth, async (req: Request, res: Response) => {
  try {
    const { userId } = (req as any).user as AuthUser;
    const id = intParam(req.params.id);
    if (id === null) { res.status(400).json({ error: "Invalid request." }); return; }
    const a = (await query("SELECT id, marks, max_marks, answer_text FROM dive_answers WHERE id = $1", [id])).rows[0];
    if (!a) { res.status(404).json({ error: "Answer not found." }); return; }
    if (!a.answer_text || a.marks >= a.max_marks) { res.status(400).json({ error: "There's nothing to challenge on that one." }); return; }
    await query(
      "INSERT INTO mark_challenges (dive_answer_id, user_id) VALUES ($1,$2) ON CONFLICT (dive_answer_id) DO NOTHING",
      [id, userId],
    );
    await systemQuery("UPDATE dive_answers SET challenged = TRUE WHERE id = $1 AND user_id = $2", [id, userId]);
    res.json({ ok: true });
  } catch (e) { serverError(res, e, "dive challenge"); }
});

/* ── GET /api/dive/board?scope=year|school ── this week's best depths ──
   Like the points leaderboard: only the top few plus the caller's own place, usernames only,
   and it starts again every Monday (UK time). */
router.get("/dive/board", requireAuth, async (req: Request, res: Response) => {
  try {
    const { userId } = (req as any).user as AuthUser;
    const scope = req.query.scope === "school" ? "school" : "year";
    const me = (await query("SELECT year_group FROM users WHERE id = $1", [userId])).rows[0];
    if (!me) { res.status(401).json({ error: "Not signed in." }); return; }

    const yearFilter = scope === "year" ? "AND u.year_group = $1" : "AND $1::int IS NOT NULL";
    const best = `SELECT u.id, u.username, u.avatar, MAX(d.depth_m)::int AS best, MIN(d.finished_at) AS first_at
                    FROM dives d JOIN users u ON u.id = d.user_id
                   WHERE d.finished_at >= ${WEEK_START} ${yearFilter}
                   GROUP BY u.id`;
    const param = [me.year_group];

    const top = (await systemQuery(`SELECT * FROM (${best}) b ORDER BY best DESC, first_at ASC LIMIT ${LEADERBOARD_TOP_N}`, param)).rows;
    const mine = (await systemQuery(`SELECT * FROM (${best}) b WHERE id = $2`, [...param, userId])).rows[0];

    let meEntry = null;
    if (mine) {
      const ahead = (await systemQuery(
        `SELECT COUNT(*)::int AS n FROM (${best}) b WHERE best > $2 OR (best = $2 AND first_at < $3)`,
        [...param, mine.best, mine.first_at],
      )).rows[0].n as number;
      meEntry = { position: ahead + 1, userId, username: mine.username, avatar: mine.avatar ?? 1, bestDepthM: mine.best };
    }
    res.json({
      scope,
      yearGroup: me.year_group,
      board: top.map((r, i) => ({ position: i + 1, userId: r.id, username: r.username, avatar: r.avatar ?? 1, bestDepthM: r.best })),
      me: meEntry,
    });
  } catch (e) { serverError(res, e, "dive board"); }
});

/* ── Nightly job: recompute each mark point's miss rate from the last 90 days of answers ──
   Called by Vercel Cron (vercel.json) with `Authorization: Bearer $CRON_SECRET`. Fails closed
   when CRON_SECRET is not set. A point's tier only follows its miss rate after
   MIN_ATTEMPTS_FOR_TIER attempts (see scoring.ts), so early noise changes nothing. */
function cronAuthorised(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(String(req.headers.authorization ?? ""));
  const want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

router.get("/internal/dive-recompute", async (req: Request, res: Response) => {
  if (!cronAuthorised(req)) { res.status(401).json({ error: "Not allowed." }); return; }
  try {
    const r = await systemQuery(
      `UPDATE mark_points mp
          SET attempts = s.n, miss_rate = GREATEST(0, LEAST(1, 1 - s.hits::float8 / s.n))
         FROM (SELECT p.id, COUNT(a.id) AS n, COUNT(a.id) FILTER (WHERE p.id = ANY(a.points_hit)) AS hits
                 FROM mark_points p
                 JOIN dive_answers a ON a.question_id = p.question_id AND a.answered_at > NOW() - INTERVAL '90 days'
                GROUP BY p.id) s
        WHERE mp.id = s.id`,
    );
    res.json({ updated: r.rowCount ?? 0, defaultMiss: DEFAULT_MISS_RATE });
  } catch (e) { serverError(res, e, "dive recompute"); }
});

export default router;
