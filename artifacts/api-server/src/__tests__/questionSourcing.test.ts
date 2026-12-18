import { describe, it, expect } from "vitest";
import { selectExemplars, buildExemplarBlock, overlapScore, assessQuestion, validateExemplar, MAX_EXEMPLARS, type Exemplar } from "../lib/questionSourcing.js";

const ex = (id: number, over: Partial<Exemplar> = {}): Exemplar => ({
  id, board: "AQA", subject: "Maths", topicCode: null, topic: "Simultaneous equations",
  source: `AQA 8300/1H, June 2023, Q${id}`, marks: 3,
  structure: "Solve two linear equations in x and y by elimination, giving both values.", commandWords: ["Solve"], licence: "paraphrase", ...over,
});

describe("selectExemplars", () => {
  it("only uses the same subject and board", () => {
    const pool = [ex(1), ex(2, { board: "OCR" }), ex(3, { subject: "Biology" })];
    expect(selectExemplars(pool, "Maths", "AQA", "simultaneous equations").map((e) => e.id)).toEqual([1]);
  });
  it("prefers an exact topic code, and caps the count", () => {
    const pool = Array.from({ length: 8 }, (_, i) => ex(i + 1, { topicCode: i === 5 ? "A19" : null }));
    const got = selectExemplars(pool, "Maths", "AQA", "simultaneous equations", "A19");
    expect(got[0].id).toBe(6);
    expect(got).toHaveLength(MAX_EXEMPLARS);
  });
  it("returns nothing when no exemplar fits the topic", () => {
    expect(selectExemplars([ex(1)], "Maths", "AQA", "photosynthesis")).toEqual([]);
  });
});

describe("subject matching", () => {
  it("treats Mathematics and GCSE Maths as Maths", () => {
    expect(selectExemplars([ex(1)], "GCSE Mathematics", "aqa", "simultaneous equations")).toHaveLength(1);
  });
});

describe("buildExemplarBlock", () => {
  it("is empty without exemplars and cites the source with them", () => {
    expect(buildExemplarBlock([])).toBe("");
    const b = buildExemplarBlock([ex(1)]);
    expect(b).toContain("AQA 8300/1H, June 2023, Q1");
    expect(b).toContain("Do not reproduce");
  });
});

describe("assessQuestion", () => {
  it("holds a copy of the exemplar and accepts an original", () => {
    const e = ex(1);
    expect(overlapScore(e.structure, e.structure)).toBe(1);
    expect(assessQuestion(e.structure, 3, [e]).status).toBe("rejected");
    const ok = assessQuestion("Find the values of p and q when 2p + q = 11 and p - q = 1.", 3, [e]);
    expect(ok).toMatchObject({ status: "unreviewed", grounded: true, exemplarIds: [1] });
  });
  it("rejects impossible marks and flags ungrounded questions", () => {
    expect(assessQuestion("Some question text here for testing only.", 0, []).status).toBe("rejected");
    expect(assessQuestion("Some question text here for testing only.", 2, []).grounded).toBe(false);
  });
});

describe("validateExemplar", () => {
  it("accepts a good row and explains a bad one", () => {
    const good = { board: "AQA", subject: "Maths", topic: "t", source: "s", structure: "x", marks: 2 };
    expect(validateExemplar(good)).toBeNull();
    expect(validateExemplar({ ...good, marks: 0 })).toMatch(/marks/);
    expect(validateExemplar({ ...good, licence: "free" })).toMatch(/licence/);
    expect(validateExemplar(null)).toBeTruthy();
  });
});

import { mathsExemplarRows } from "../lib/exemplarSeed.js";
describe("starting exemplars", () => {
  it("come from real cited AQA questions, with no duplicate keys", () => {
    const rows = mathsExemplarRows();
    expect(rows.length).toBeGreaterThan(100);
    expect(rows.every((r) => /^AQA 8300\/\d[FH], .+, Q\d+[a-z]?$/.test(r.source))).toBe(true);
    const keys = rows.map((r) => `${r.source}|${r.topic}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
