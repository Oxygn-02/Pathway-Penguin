import type { PastQuestion } from "./pastQuestions.js";

export interface Verdict { pass: boolean; notes: string }

export const CHECK_SYSTEM = `You are a strict exam moderator checking one question that was extracted from a real exam paper's PDF, together with its mark scheme, before it is shown to a GCSE student.
Text extraction is imperfect: fractions, powers, symbols and diagrams can be lost or garbled. Check ALL of the following:
1. READABLE: the question is complete and makes sense on its own as text. It does not depend on a diagram, graph, table, figure or image that is missing. Maths symbols are intact, so every number and expression the student needs is present.
2. MATCHED: the mark scheme answers THIS question (same part, same topic, same numbers), not a neighbouring one.
3. MARKS: the marks stated on the question agree with the marks in the mark scheme.
4. CORRECT: the mark scheme's answer is factually and mathematically correct for the question as written. Work it out yourself where you can.
5. SAFE: nothing inappropriate for students aged 14 to 18.
If you are unsure about any point, fail it. A wrongly passed question teaches a student something wrong.
Reply with ONLY JSON: {"pass": true|false, "notes": "one or two sentences naming the first problem, or 'ok'"}`;

export function checkPrompt(q: Pick<PastQuestion, "source" | "subject" | "marks" | "questionText" | "markScheme">): string {
  return `Source: ${q.source}\nSubject: ${q.subject}\nMarks stated: ${q.marks}\n\nQUESTION (extracted text):\n${q.questionText}\n\nMARK SCHEME (extracted text):\n${q.markScheme}`;
}

/** Read the moderator's reply. Anything that is not a clear pass counts as a fail. */
export function parseVerdict(text: string): Verdict {
  try {
    const m = text.match(/\{[\s\S]*\}/);
    const j = JSON.parse(m ? m[0] : text);
    const notes = typeof j.notes === "string" ? j.notes.slice(0, 500) : "";
    return { pass: j.pass === true, notes: notes || (j.pass === true ? "ok" : "no reason given") };
  } catch { return { pass: false, notes: "The check reply could not be read." }; }
}
