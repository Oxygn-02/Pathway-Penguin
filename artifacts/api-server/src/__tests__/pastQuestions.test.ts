import { describe, it, expect } from "vitest";
import { pickPastQuestion, toQuizQuestion, validatePastQuestion, type PastQuestion } from "../lib/pastQuestions.js";

const pq = (id: number, o: Partial<PastQuestion> = {}): PastQuestion => ({
  id, board: "AQA", subject: "Maths", topicCode: null, topic: "Simultaneous equations", source: `AQA 8300/1H, June 2023, Q${id}`,
  paperUrl: "u", markSchemeUrl: "m", questionText: "Solve the simultaneous equations", marks: 4, markScheme: "M1 A1", needsFigure: false, ...o,
});

describe("pickPastQuestion", () => {
  it("skips questions already seen and ones that need a figure", () => {
    const pool = [pq(1), pq(2, { needsFigure: true }), pq(3)];
    expect(pickPastQuestion(pool, new Set([1]), "Maths", "AQA", "simultaneous equations")?.id).toBe(3);
  });
  it("returns null when nothing unseen fits, so AI can write one", () => {
    expect(pickPastQuestion([pq(1)], new Set([1]), "Maths", "AQA", "simultaneous equations")).toBeNull();
    expect(pickPastQuestion([pq(1)], new Set(), "Maths", "AQA", "photosynthesis")).toBeNull();
    expect(pickPastQuestion([pq(1, { board: "OCR" })], new Set(), "Maths", "AQA", "simultaneous equations")).toBeNull();
  });
  it("prefers exact topic code, then the least-used question", () => {
    const pool = [pq(1), pq(2, { topicCode: "A19" }), pq(3)];
    expect(pickPastQuestion(pool, new Set(), "Mathematics", "AQA", "simultaneous equations", "A19")?.id).toBe(2);
    expect(pickPastQuestion([pq(1), pq(3)], new Set(), "Maths", "AQA", "simultaneous equations", null, new Map([[1, 9]]))?.id).toBe(3);
  });
});

describe("toQuizQuestion / validatePastQuestion", () => {
  it("carries the source and uses the mark scheme as the answer", () => {
    const q = toQuizQuestion(pq(7));
    expect(q.answer).toBe("M1 A1");
    expect(q.pastPaper.source).toContain("Q7");
  });
  it("validates imports", () => {
    const ok = { board: "AQA", subject: "Maths", source: "s", questionText: "q", markScheme: "m", marks: 2 };
    expect(validatePastQuestion(ok)).toBeNull();
    expect(validatePastQuestion({ ...ok, markScheme: "" })).toMatch(/markScheme/);
    expect(validatePastQuestion({ ...ok, marks: 0 })).toMatch(/marks/);
  });
});

import { parseVerdict, checkPrompt, CHECK_SYSTEM } from "../lib/pastQuestionCheck.js";
describe("Claude sense check", () => {
  it("reads a pass and treats anything unclear as a fail", () => {
    expect(parseVerdict('{"pass": true, "notes": "ok"}').pass).toBe(true);
    expect(parseVerdict('Sure! {"pass": true, "notes": "ok"} done').pass).toBe(true);
    expect(parseVerdict('{"pass": "yes"}').pass).toBe(false);
    expect(parseVerdict("looks fine to me").pass).toBe(false);
    expect(parseVerdict('{"pass": false, "notes": "Fraction missing."}').notes).toBe("Fraction missing.");
  });
  it("sends the question, the mark scheme and the source to the checker", () => {
    const p = checkPrompt({ source: "AQA 8461/1H, June 2022, Q01.6", subject: "Biology", marks: 2, questionText: "Calculate it", markScheme: "8%" });
    expect(p).toContain("Q01.6"); expect(p).toContain("Calculate it"); expect(p).toContain("8%");
    expect(CHECK_SYSTEM).toContain("fail");
  });
});
