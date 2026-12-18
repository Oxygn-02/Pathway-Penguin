import { subjectKey } from "./questionSourcing.js";

/** A real past-paper question as the server holds it. */
export interface PastQuestion {
  id: number; board: string; subject: string; topicCode: string | null; topic: string; source: string;
  paperUrl: string; markSchemeUrl: string; questionText: string; marks: number; markScheme: string; needsFigure: boolean;
}

const STOP = new Set(["the", "and", "of", "a", "an", "to", "in", "for", "with", "on", "by", "using", "use"]);
const tw = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));

/**
 * Pick the best real question for a topic that this student has not seen. Exact topic code first, then
 * topic words. Returns null when nothing unseen fits (the caller then falls back to an AI-written question).
 * Ties go to the least-used question so a whole class is spread over the bank.
 */
export function pickPastQuestion(pool: PastQuestion[], seen: Set<number>, subject: string, board: string, topic: string, topicCode?: string | null, useCounts: Map<number, number> = new Map()): PastQuestion | null {
  const want = new Set(tw(topic));
  const scored = pool
    .filter((q) => !seen.has(q.id) && !q.needsFigure && subjectKey(q.subject) === subjectKey(subject) && q.board.toLowerCase() === board.toLowerCase())
    .map((q) => {
      let score = 0;
      if (topicCode && q.topicCode && q.topicCode.toLowerCase() === topicCode.toLowerCase()) score += 100;
      for (const w of tw(`${q.topic} ${q.questionText}`)) if (want.has(w)) score += 1;
      return { q, score };
    })
    .filter((x) => x.score >= 2);
  scored.sort((a, b) => b.score - a.score || (useCounts.get(a.q.id) ?? 0) - (useCounts.get(b.q.id) ?? 0) || a.q.id - b.q.id);
  return scored[0]?.q ?? null;
}

export function validatePastQuestion(x: any): string | null {
  if (!x || typeof x !== "object") return "not an object";
  for (const k of ["board", "subject", "source", "questionText", "markScheme"]) {
    if (typeof x[k] !== "string" || !x[k].trim()) return `${k} is required`;
  }
  if (x.questionText.length > 6000 || x.markScheme.length > 12000) return "text is too long";
  if (!Number.isInteger(x.marks) || x.marks < 1 || x.marks > 30) return "marks must be a whole number from 1 to 30";
  return null;
}

/** The shape the quiz screen already uses for a question, so a real question drops straight in. */
export function toQuizQuestion(q: PastQuestion) {
  return {
    question: q.questionText, marks: q.marks, partAnswers: null,
    // The existing answer checker marks against `answer`, so it gets the real mark scheme.
    answer: q.markScheme, steps: [], traceTable: null, graph: null,
    pastPaper: { id: q.id, source: q.source, paperUrl: q.paperUrl, markSchemeUrl: q.markSchemeUrl },
  };
}
