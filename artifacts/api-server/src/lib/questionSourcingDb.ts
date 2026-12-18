import { systemQuery } from "../db.js";
import { rowToExemplar } from "./exemplarSeed.js";
import { assessQuestion, buildExemplarBlock, selectExemplars, PROMPT_VERSION, type Exemplar } from "./questionSourcing.js";

export interface Grounding { subject: string; board: string; topic: string; topicCode?: string | null }

const clip = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");

/** Read and tidy the `grounding` field a client may send. Null if it is missing or unusable. */
export function cleanGrounding(g: any): Grounding | null {
  const subject = clip(g?.subject, 100).trim(), board = clip(g?.board, 50).trim(), topic = clip(g?.topic, 300).trim();
  if (!subject || !board || !topic) return null;
  return { subject, board, topic, topicCode: clip(g?.topicCode, 20).trim() || null };
}

/** Exemplars for this topic. Never throws: question writing must still work if the lookup fails. */
export async function exemplarsFor(g: Grounding): Promise<Exemplar[]> {
  try {
    const { rows } = await systemQuery(
      "SELECT * FROM question_exemplars WHERE active AND lower(board) = lower($1)", [g.board]);
    return selectExemplars(rows.map(rowToExemplar), g.subject, g.board, g.topic, g.topicCode);
  } catch (e) { console.warn("exemplar lookup failed"); return []; }
}

export { buildExemplarBlock };

/** Pull the question text and marks out of the model's JSON reply. */
export function readQuestion(text: string): { question: string; marks: unknown } | null {
  try {
    const m = text.match(/\{[\s\S]*\}/);
    const j = JSON.parse(m ? m[0] : text);
    return typeof j.question === "string" ? { question: j.question, marks: j.marks } : null;
  } catch { return null; }
}

/** Record what a generated question was based on. Fire and forget. */
export async function recordGenerated(userId: number, g: Grounding, exemplars: Exemplar[], text: string, model: string): Promise<void> {
  try {
    const q = readQuestion(text);
    if (!q) return;
    const p = assessQuestion(q.question, q.marks, exemplars);
    await systemQuery(
      `INSERT INTO generated_questions (user_id, board, subject, topic, question_text, marks, exemplar_ids, grounded, max_overlap, status, model, prompt_version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [userId, g.board, g.subject, g.topic, q.question.slice(0, 8000), Number.isInteger(q.marks) ? q.marks : null,
        p.exemplarIds, p.grounded, p.maxOverlap, p.status, model, PROMPT_VERSION]);
  } catch { console.warn("could not record generated question"); }
}
