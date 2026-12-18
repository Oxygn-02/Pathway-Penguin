import type { Q } from "../db.js";
import { MATHS_JUN23, MATHS_COVERAGE_EXTRAS, MATHS_PAPERS, mathsTopicByCode } from "./marking/aqaMaths.js";
import type { Exemplar } from "./questionSourcing.js";

export interface ExemplarRow {
  board: string; subject: string; topicCode: string | null; topic: string; source: string;
  marks: number; structure: string; commandWords: string[]; licence: "paraphrase";
}

/**
 * Starting exemplars: the real AQA GCSE Maths questions already cited in docs/marking/aqa-gcse-maths.md.
 * The marking code records each question's paper, number, marks and topic tags, but not its wording,
 * so these exemplars say what the question tests and how many marks it carries. They are a starting
 * point. Richer descriptions (what the question asks, command words, data shown) are added through
 * POST /api/admin/exemplars, one subject at a time.
 */
export function mathsExemplarRows(): ExemplarRow[] {
  const out: ExemplarRow[] = [];
  const add = (source: string, marks: number, topics: string[], note?: string) => {
    for (const code of topics) {
      const t = mathsTopicByCode(code);
      if (!t) continue;
      out.push({
        board: "AQA", subject: "Maths", topicCode: code, topic: t.title, source, marks,
        structure: `A ${marks}-mark AQA GCSE Maths question on: ${t.title}.${note ? ` ${note}` : ""}`,
        commandWords: [], licence: "paraphrase",
      });
    }
  };
  for (const q of MATHS_JUN23) {
    const spec = MATHS_PAPERS.find((p) => p.id === q.paper);
    add(`AQA ${spec?.code ?? q.paper}, June 2023, Q${q.q}`, q.marks, q.topics);
  }
  for (const q of MATHS_COVERAGE_EXTRAS) {
    const code = q.paper.replace(/^8300(\d)([FH])$/, "8300/$1$2");
    add(`AQA ${code}, ${q.series}, Q${q.q}`, q.marks, q.topics, q.note);
  }
  return out;
}

/** Insert the starting exemplars that are missing. Safe on every start. */
export async function seedExemplars(q: Q): Promise<void> {
  for (const r of mathsExemplarRows()) {
    await q(
      `INSERT INTO question_exemplars (board, subject, topic_code, topic, source, marks, structure, command_words, licence)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (board, subject, source, topic) DO NOTHING`,
      [r.board, r.subject, r.topicCode, r.topic, r.source, r.marks, r.structure, r.commandWords, r.licence],
    );
  }
}

export function rowToExemplar(r: any): Exemplar {
  return {
    id: r.id, board: r.board, subject: r.subject, topicCode: r.topic_code, topic: r.topic, source: r.source,
    marks: r.marks, structure: r.structure, commandWords: r.command_words ?? [], licence: r.licence,
  };
}
