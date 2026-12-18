import { Router, type IRouter, type Request, type Response } from "express";
import { systemQuery } from "../db.js";
import { checkAdmin } from "../lib/adminAuth.js";
import { serverError } from "../lib/http.js";
import { validateExemplar } from "../lib/questionSourcing.js";

const router: IRouter = Router();

/* ── POST /api/admin/exemplars ── add real past-paper exemplars (admin password) ──
 * Body: { password, exemplars: [{ board, subject, topicCode?, topic, source, marks, structure, commandWords?, licence? }] }
 * `structure` is OUR description of the question, not the board's wording, unless licence is "permission" or "open". */
router.post("/admin/exemplars", async (req: Request, res: Response) => {
  try {
    if (!checkAdmin(req, res)) return;
    const list = req.body?.exemplars;
    if (!Array.isArray(list) || list.length === 0 || list.length > 500) {
      res.status(400).json({ error: "Send between 1 and 500 exemplars." });
      return;
    }
    const errors: string[] = [];
    list.forEach((x: any, i: number) => { const e = validateExemplar(x); if (e) errors.push(`#${i + 1}: ${e}`); });
    if (errors.length) { res.status(400).json({ error: "Some exemplars are invalid.", errors: errors.slice(0, 20) }); return; }
    let added = 0;
    for (const x of list) {
      const r = await systemQuery(
        `INSERT INTO question_exemplars (board, subject, topic_code, topic, source, marks, structure, command_words, licence)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (board, subject, source, topic) DO NOTHING`,
        [x.board.trim(), x.subject.trim(), x.topicCode ?? null, x.topic.trim(), x.source.trim(), x.marks, x.structure.trim(), x.commandWords ?? [], x.licence ?? "paraphrase"]);
      added += r.rowCount ?? 0;
    }
    res.json({ added, skippedAsDuplicates: list.length - added });
  } catch (e) { serverError(res, e, "import exemplars"); }
});

/* ── GET /api/admin/question-sources ── coverage and review queue (x-admin-password header) ── */
router.get("/admin/question-sources", async (req: Request, res: Response) => {
  try {
    if (!checkAdmin(req, res)) return;
    const coverage = (await systemQuery(
      `SELECT board, subject, COUNT(*)::int AS exemplars, COUNT(DISTINCT topic)::int AS topics
         FROM question_exemplars WHERE active GROUP BY board, subject ORDER BY board, subject`)).rows;
    const generated = (await systemQuery(
      `SELECT subject, COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE grounded)::int AS grounded,
              COUNT(*) FILTER (WHERE status = 'unreviewed')::int AS unreviewed,
              COUNT(*) FILTER (WHERE status = 'approved')::int AS approved,
              COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected
         FROM generated_questions GROUP BY subject ORDER BY subject`)).rows;
    res.json({ coverage, generated });
  } catch (e) { serverError(res, e, "question sources"); }
});

export default router;
