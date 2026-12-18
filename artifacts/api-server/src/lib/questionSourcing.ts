/**
 * Question sourcing: where every generated question comes from.
 *
 * The rule: the AI never invents an exam question from memory. It writes an ORIGINAL question
 * modelled on real past-paper exemplars held in `question_exemplars`. Each exemplar records the
 * paper it came from (board, series, paper, question number), and each generated question
 * records which exemplars it was modelled on, the model, and the prompt version. So for any
 * question a student saw, we can say exactly what it was based on.
 *
 * Exemplars hold OUR paraphrase of the question (the structure, command word, data type and
 * marks), not the board's wording, unless `licence` says we have permission for the exact text.
 */

export const PROMPT_VERSION = "q-ground-1";
export const MAX_EXEMPLARS = 3;

export type ExemplarLicence = "paraphrase" | "permission" | "open";
export type GeneratedStatus = "unreviewed" | "approved" | "rejected";

export interface Exemplar {
  id: number;
  board: string;
  subject: string;
  topicCode: string | null;
  topic: string;
  source: string;       // e.g. "AQA 8300/1H, June 2023, Q7"
  marks: number;
  structure: string;    // our paraphrase of what the question asks and how it is built
  commandWords: string[];
  licence: ExemplarLicence;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const words = (s: string) => norm(s).split(" ").filter(Boolean);

/** Words in the topic, minus filler, for scoring how well an exemplar fits. */
const STOP = new Set(["the", "and", "of", "a", "an", "to", "in", "for", "with", "on", "by", "using", "use"]);
const topicWords = (s: string) => words(s).filter((w) => w.length > 2 && !STOP.has(w));

/** "Mathematics", "GCSE Maths" and "Maths" are the same subject for matching. */
export function subjectKey(s: string): string {
  const k = norm(s).replace(/\b(gcse|a level|level|l2|certificate|and)\b/g, " ").replace(/\s+/g, " ").trim();
  return k.replace(/\bmathematics\b/, "maths");
}

/** Pick up to MAX_EXEMPLARS exemplars for a topic. Same subject and board only, best topic match first. */
export function selectExemplars(pool: Exemplar[], subject: string, board: string, topic: string, topicCode?: string | null): Exemplar[] {
  const sub = subjectKey(subject), brd = norm(board);
  const want = new Set(topicWords(topic));
  return pool
    .filter((e) => subjectKey(e.subject) === sub && norm(e.board) === brd)
    .map((e) => {
      let score = 0;
      if (topicCode && e.topicCode && norm(e.topicCode) === norm(topicCode)) score += 100;
      const have = new Set(topicWords(`${e.topic} ${e.structure}`));
      for (const w of want) if (have.has(w)) score += 1;
      return { e, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.e.id - b.e.id)
    .slice(0, MAX_EXEMPLARS)
    .map((x) => x.e);
}

/** The block added to the question-writing prompt. Empty when there are no exemplars. */
export function buildExemplarBlock(exemplars: Exemplar[]): string {
  if (!exemplars.length) return "";
  const lines = exemplars.map((e, i) =>
    `${i + 1}. [${e.source}] ${e.marks} mark${e.marks === 1 ? "" : "s"}. ${e.structure}` +
    (e.commandWords.length ? ` Command words: ${e.commandWords.join(", ")}.` : ""));
  return `\n\nREFERENCE PAST-PAPER QUESTIONS (real ${exemplars[0].board} questions on this topic, described in our words):
${lines.join("\n")}
Write a NEW question of the same type, difficulty and mark allocation as these. Use new numbers, data and scenarios. Do not reproduce any real exam question word for word.`;
}

/** Share of the candidate's 5-word runs that also appear in a reference text (0 to 1). */
export function overlapScore(candidate: string, reference: string): number {
  const c = words(candidate), r = words(reference);
  const N = 5;
  if (c.length < N || r.length < N) return 0;
  const grams = new Set<string>();
  for (let i = 0; i + N <= r.length; i++) grams.add(r.slice(i, i + N).join(" "));
  let hit = 0, total = 0;
  for (let i = 0; i + N <= c.length; i++) { total++; if (grams.has(c.slice(i, i + N).join(" "))) hit++; }
  return total ? hit / total : 0;
}

/** Above this the question is too close to an exemplar and is held for review rather than approved. */
export const COPY_THRESHOLD = 0.3;

export interface Provenance {
  exemplarIds: number[];
  grounded: boolean;
  maxOverlap: number;
  status: GeneratedStatus;
}

/** Deterministic checks on a generated question. */
export function assessQuestion(questionText: string, marks: unknown, exemplars: Exemplar[]): Provenance {
  const maxOverlap = exemplars.reduce((m, e) => Math.max(m, overlapScore(questionText, e.structure)), 0);
  const marksOk = Number.isInteger(marks) && (marks as number) >= 1 && (marks as number) <= 12;
  const tooClose = maxOverlap >= COPY_THRESHOLD;
  return {
    exemplarIds: exemplars.map((e) => e.id),
    grounded: exemplars.length > 0,
    maxOverlap: Math.round(maxOverlap * 1000) / 1000,
    // Nothing is auto-approved: a person approves a question before it counts as checked.
    status: !marksOk || tooClose ? "rejected" : "unreviewed",
  };
}

/** Validate one exemplar row from an import file. Returns an error string or null. */
export function validateExemplar(x: any): string | null {
  if (!x || typeof x !== "object") return "not an object";
  for (const k of ["board", "subject", "topic", "source", "structure"]) {
    if (typeof x[k] !== "string" || !x[k].trim()) return `${k} is required`;
    if (x[k].length > 1000) return `${k} is too long`;
  }
  if (!Number.isInteger(x.marks) || x.marks < 1 || x.marks > 30) return "marks must be a whole number from 1 to 30";
  if (x.licence !== undefined && !["paraphrase", "permission", "open"].includes(x.licence)) return "licence must be paraphrase, permission or open";
  if (x.commandWords !== undefined && (!Array.isArray(x.commandWords) || x.commandWords.some((w: unknown) => typeof w !== "string"))) return "commandWords must be a list of words";
  return null;
}
