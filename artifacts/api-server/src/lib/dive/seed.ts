import type { Q } from "../../db.js";
import { SEED_PAPERS } from "./seedData.js";

/**
 * Puts the starter papers in when they are missing. Safe to run on every start: a paper that
 * already exists (matched by slug) is left alone, so edits made in the database are kept.
 */
export async function seedDivePapers(q: Q): Promise<void> {
  for (const p of SEED_PAPERS) {
    const ins = await q(
      `INSERT INTO dive_papers (slug, subject, name, board) VALUES ($1,$2,$3,$4)
       ON CONFLICT (slug) DO NOTHING RETURNING id`,
      [p.slug, p.subject, p.name, p.board],
    );
    const paperId = ins.rows[0]?.id as number | undefined;
    if (!paperId) continue;
    let pos = 0;
    for (const question of p.questions) {
      const qr = await q(
        `INSERT INTO dive_questions (paper_id, position, question_text, marks, is_long, no_spaces)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [paperId, pos++, question.q, question.marks, !!question.long, !!question.ns],
      );
      const qid = qr.rows[0].id as number;
      for (const pt of question.pts) {
        await q(
          "INSERT INTO mark_points (question_id, label, accept, marks) VALUES ($1,$2,$3,$4)",
          [qid, pt.l, pt.re, pt.m ?? 1],
        );
      }
    }
  }
}
