import { Router, type IRouter, type Request, type Response } from "express";
import { query, systemQuery } from "../db.js";
import { checkAdmin } from "../lib/adminAuth.js";
import { serverError } from "../lib/http.js";
import { requireAuth, type AuthUser } from "../middleware/auth.js";
import { getAnthropic, isAnthropicConfigured } from "@workspace/integrations-anthropic-ai";
import { CHECK_SYSTEM, checkPrompt, parseVerdict } from "../lib/pastQuestionCheck.js";
import { pickPastQuestion, toQuizQuestion, validatePastQuestion, type PastQuestion } from "../lib/pastQuestions.js";

const router: IRouter = Router();

const toPast = (r: any): PastQuestion => ({
  id: r.id, board: r.board, subject: r.subject, topicCode: r.topic_code, topic: r.topic, source: r.source,
  paperUrl: r.paper_url, markSchemeUrl: r.mark_scheme_url, questionText: r.question_text, marks: r.marks,
  markScheme: r.mark_scheme, needsFigure: r.needs_figure,
});
const clip = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n).trim() : "");

/* ── POST /api/past-questions/next ── a real, approved question this student has not seen ──
 * Body: { subject, board, topic, topicCode? }. Returns { question: null } when none fits, so the
 * app falls back to an AI-written question. The question is marked as seen by this student. */
router.post("/past-questions/next", requireAuth, async (req: Request, res: Response) => {
  try {
    const { userId } = (req as any).user as AuthUser;
    const subject = clip(req.body?.subject, 100), board = clip(req.body?.board, 50), topic = clip(req.body?.topic, 300);
    if (!subject || !board || !topic) { res.json({ question: null }); return; }
    const pool = (await systemQuery("SELECT * FROM past_questions WHERE status = 'approved' AND check_status = 'pass' AND lower(board) = lower($1)", [board])).rows.map(toPast);
    const seen = new Set<number>((await systemQuery("SELECT past_question_id FROM past_question_seen WHERE user_id = $1", [userId])).rows.map((r) => r.past_question_id));
    const counts = new Map<number, number>((await systemQuery("SELECT past_question_id AS id, COUNT(*)::int AS n FROM past_question_seen GROUP BY 1")).rows.map((r) => [r.id, r.n]));
    const q = pickPastQuestion(pool, seen, subject, board, topic, clip(req.body?.topicCode, 20) || null, counts);
    if (!q) { res.json({ question: null }); return; }
    await systemQuery("INSERT INTO past_question_seen (user_id, past_question_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [userId, q.id]);
    res.json({ question: toQuizQuestion(q) });
  } catch (e) { serverError(res, e, "past question"); }
});

/* ── POST /api/admin/past-questions ── load extracted questions into the review queue (status pending) ── */
router.post("/admin/past-questions", async (req: Request, res: Response) => {
  try {
    if (!checkAdmin(req, res)) return;
    const list = req.body?.questions;
    if (!Array.isArray(list) || !list.length || list.length > 300) { res.status(400).json({ error: "Send between 1 and 300 questions." }); return; }
    const errors: string[] = [];
    list.forEach((x: any, i: number) => { const e = validatePastQuestion(x); if (e) errors.push(`#${i + 1}: ${e}`); });
    if (errors.length) { res.status(400).json({ error: "Some questions are invalid.", errors: errors.slice(0, 20) }); return; }
    let added = 0;
    for (const x of list) {
      const needsFigure = Array.isArray(x.flags) && x.flags.includes("needs_figure");
      const r = await systemQuery(
        `INSERT INTO past_questions (board, subject, topic_code, topic, source, paper_url, mark_scheme_url, question_text, marks, mark_scheme, needs_figure)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (board, subject, source) DO NOTHING`,
        [x.board.trim(), x.subject.trim(), clip(x.topicCode, 20) || null, clip(x.topic, 300), x.source.trim(), clip(x.paperUrl, 500), clip(x.markSchemeUrl, 500),
          x.questionText.trim(), x.marks, x.markScheme.trim(), needsFigure]);
      added += r.rowCount ?? 0;
    }
    res.json({ added, skippedAsDuplicates: list.length - added });
  } catch (e) { serverError(res, e, "import past questions"); }
});

/* ── POST /api/admin/past-questions/check ── Claude moderates pending questions before any student sees them ──
 * Body: { password, limit? (1 to 20, default 10) }. Each unchecked question is checked for: readable, matched to
 * its mark scheme, marks agree, answer correct. A pass sets check_status pass and status approved; a fail keeps it
 * pending with the reason in check_notes. A student only ever gets approved rows whose check passed. */
router.post("/admin/past-questions/check", async (req: Request, res: Response) => {
  try {
    if (!checkAdmin(req, res)) return;
    if (!isAnthropicConfigured()) { res.status(503).json({ error: "The AI key is not set." }); return; }
    const limit = Math.min(Math.max(Number(req.body?.limit) || 10, 1), 20);
    const rows = (await systemQuery("SELECT * FROM past_questions WHERE check_status = 'unchecked' AND status = 'pending' ORDER BY id LIMIT $1", [limit])).rows.map(toPast);
    const results: Array<{ id: number; source: string; pass: boolean; notes: string }> = [];
    for (const q of rows) {
      let v = { pass: false, notes: "The check could not run." };
      try {
        const m = await getAnthropic().messages.create({
          model: process.env.CLAUDE_MODEL || "claude-haiku-5-5", max_tokens: 300, system: CHECK_SYSTEM,
          messages: [{ role: "user", content: [{ type: "text", text: checkPrompt(q) }] }],
        });
        v = parseVerdict(m.content.filter((b) => b.type === "text").map((b: any) => b.text).join(""));
      } catch { /* leave as a fail so it is retried by hand */ }
      await systemQuery(
        "UPDATE past_questions SET check_status = $2, check_notes = $3, checked_at = NOW(), status = CASE WHEN $2 = 'pass' THEN 'approved' ELSE status END WHERE id = $1",
        [q.id, v.pass ? "pass" : "fail", v.notes]);
      results.push({ id: q.id, source: q.source, ...v });
    }
    res.json({ checked: results.length, passed: results.filter((r) => r.pass).length, results });
  } catch (e) { serverError(res, e, "check past questions"); }
});

/* ── PATCH /api/admin/past-questions/:id ── approve or reject, and set topic and licence ──
 * Body: { password, status?, topicCode?, topic?, needsFigure?, licence?, questionText?, markScheme? } */
router.patch("/admin/past-questions/:id", async (req: Request, res: Response) => {
  try {
    if (!checkAdmin(req, res)) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) { res.status(400).json({ error: "Bad id." }); return; }
    const b = req.body ?? {};
    if (b.status !== undefined && !["pending", "approved", "rejected"].includes(b.status)) { res.status(400).json({ error: "Bad status." }); return; }
    if (b.licence !== undefined && !["unconfirmed", "permission", "open"].includes(b.licence)) { res.status(400).json({ error: "Bad licence." }); return; }
    const r = await systemQuery(
      `UPDATE past_questions SET status = COALESCE($2, status), topic_code = COALESCE($3, topic_code), topic = COALESCE($4, topic),
         needs_figure = COALESCE($5, needs_figure), licence = COALESCE($6, licence),
         question_text = COALESCE($7, question_text), mark_scheme = COALESCE($8, mark_scheme) WHERE id = $1`,
      [id, b.status ?? null, clip(b.topicCode, 20) || null, clip(b.topic, 300) || null, typeof b.needsFigure === "boolean" ? b.needsFigure : null,
        b.licence ?? null, clip(b.questionText, 6000) || null, clip(b.markScheme, 12000) || null]);
    res.json({ updated: r.rowCount ?? 0 });
  } catch (e) { serverError(res, e, "update past question"); }
});

/* ── GET /api/admin/past-questions ── review queue and counts (x-admin-password header) ── */
router.get("/admin/past-questions", async (req: Request, res: Response) => {
  try {
    if (!checkAdmin(req, res)) return;
    const status = typeof req.query.status === "string" ? req.query.status : "pending";
    const counts = (await systemQuery("SELECT subject, status, COUNT(*)::int AS n FROM past_questions GROUP BY 1,2 ORDER BY 1,2")).rows;
    const rows = (await systemQuery("SELECT * FROM past_questions WHERE status = $1 ORDER BY id LIMIT 50", [status])).rows.map(toPast);
    res.json({ counts, rows });
  } catch (e) { serverError(res, e, "list past questions"); }
});

export default router;
