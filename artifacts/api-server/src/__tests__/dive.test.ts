import { describe, it, expect } from "vitest";
import {
  depthGain, effectiveMiss, markAnswer, scoredSeconds, tierFromMiss, pointTier, type MarkPoint,
} from "../lib/dive/scoring.js";
import { SEED_PAPERS } from "../lib/dive/seedData.js";

const pt = (id: number, accept: string[], marks = 1, missRate = 0.55, attempts = 0): MarkPoint =>
  ({ id, label: `p${id}`, accept, marks, missRate, attempts });

describe("dive tiers", () => {
  it("uses the miss-rate bands", () => {
    expect([0, 0.44, 0.45, 0.69, 0.7, 0.87, 0.88, 1].map(tierFromMiss)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });
  it("treats a point with fewer than 30 attempts as Reef", () => {
    expect(pointTier({ missRate: 0.95, attempts: 29 })).toBe(1);
    expect(effectiveMiss({ missRate: 0.95, attempts: 30 })).toBe(0.95);
    expect(pointTier({ missRate: 0.95, attempts: 30 })).toBe(3);
  });
});

describe("dive depth", () => {
  it("is marks x 100 x (0.5 + speed) x multiplier", () => {
    expect(depthGain(1, 0, 0, 20)).toBe(150);   // instant: 1.5
    expect(depthGain(1, 0, 20, 20)).toBe(50);   // last second: 0.5
    expect(depthGain(2, 2, 10, 30)).toBe(Math.round(2 * 100 * (0.5 + 2 / 3) * 1.7));
    expect(depthGain(1, 3, 0, 20)).toBe(330);
  });
  it("is zero with no marks", () => {
    expect(depthGain(0, -1, 5, 20)).toBe(0);
  });
});

describe("dive timing", () => {
  it("uses the larger of the client and server time", () => {
    expect(scoredSeconds(2, 15, 20)).toBe(12); // server 15 - 3s grace
    expect(scoredSeconds(9, 5, 20)).toBe(9);
  });
  it("assumes the full time when the server never saw the question", () => {
    expect(scoredSeconds(1, null, 20)).toBe(20);
  });
  it("rejects answers long after the timer ran out", () => {
    expect(scoredSeconds(5, 60, 20)).toBeNull();
  });
  it("ignores nonsense from the client", () => {
    expect(scoredSeconds("fast", 4, 20)).toBe(20);
    expect(scoredSeconds(-5, 10, 20)).toBe(7);
  });
});

describe("dive marking", () => {
  const q = { marks: 2, noSpaces: false };
  it("caps marks and takes the best points first", () => {
    const pts = [pt(1, ["a"]), pt(2, ["b"], 1, 0.9, 40), pt(3, ["c"])];
    const r = markAnswer(q, pts, "a b c");
    expect(r.marks).toBe(2);
    expect(r.used.map((p) => p.id)).toEqual([2, 1]);
    expect(r.matched).toHaveLength(3);
    expect(r.tier).toBe(3);
  });
  it("gives nothing for a blank answer", () => {
    expect(markAnswer(q, [pt(1, [".*"])], "   ")).toMatchObject({ marks: 0, tier: -1 });
  });
  it("survives a broken pattern", () => {
    expect(markAnswer(q, [pt(1, ["(unclosed"])], "x").marks).toBe(0);
  });
  it("stops after a single point worth the whole question", () => {
    const r = markAnswer(q, [pt(1, ["full"], 2), pt(2, ["other"])], "full other");
    expect(r.used.map((p) => p.id)).toEqual([1]);
  });
});

/**
 * The risk the school meeting turns on: a correct answer in different words must score.
 * Every starter question has several ways to say a right answer; a wrong one must not.
 */
const CORRECT: Record<string, string[]> = {
  "Name the part of the cell where aerobic respiration takes place.": ["mitochondria", "The mitochondria", "mitochondrion", "it's the mitochondria", "Mitochondria."],
  "Give one factor that affects the rate of a chemical reaction.": ["temperature", "Concentration", "adding a catalyst", "surface area", "heating it up"],
  "State the unit of electrical resistance.": ["ohm", "Ohms", "ohm (Ω)", "Ω", "the ohm"],
  "Explain why increasing the temperature increases the rate of a reaction.": [
    "particles have more energy so they move faster and collide more often",
    "more collisions with more kinetic energy, so more reach the activation energy",
    "the particles move faster and there are more frequent collisions",
  ],
  "Name one noble gas.": ["helium", "Argon", "neon", "He", "xenon"],
  "Give two ways the body stops pathogens getting in.": ["skin and stomach acid", "mucus and cilia", "skin, nose hairs", "the skin and mucus in the nose", "stomach acid and the skin"],
  "Name the gas produced when a metal reacts with an acid.": ["hydrogen", "Hydrogen gas", "H2", "it makes hydrogen", "h₂"],
  "Name the process plants use to make glucose.": ["photosynthesis", "Photosynthesis.", "it is photosynthesis", "photosynthesising", "PHOTOSYNTHESIS"],
  "Name the force that pulls objects towards the Earth.": ["gravity", "Gravitational force", "weight", "the force of gravity", "gravitational pull"],
  "What is the chemical symbol for sodium?": ["Na", "na", "NA", "It's Na", "Na."],
  "Write 0.375 as a fraction in its simplest form.": ["3/8", "3 / 8", "three eighths", "3/8 ", "the answer is 3/8"],
  "Solve 3x + 7 = 22": ["5", "x=5", "x = 5", "X = 5", "x is 5"],
  "Work out 15% of 240.": ["36", "36.", "answer 36", "= 36", "ans: 36"],
  "Write down a prime number between 20 and 30.": ["23", "29", " 23 ", "29.", "it is 23"],
  "Expand and simplify (x + 3)(x + 2)": ["x^2+5x+6", "x² + 5x + 6", "x^2 + 5x + 6", "X2+5X+6", "x**2 + 5x + 6"],
  "Find the next term: 2, 5, 10, 17, …": ["26", "26.", "the next term is 26", "= 26", "answer 26"],
  "Name a quadrilateral with exactly one pair of parallel sides.": ["trapezium", "A trapezium", "trapezoid", "Trapezium.", "it's a trapezium"],
  "Write 4/5 as a percentage.": ["80%", "80", "80 %", "80 percent", "= 80%"],
  "Work out the median of 3, 9, 4, 7, 12.": ["7", "7.", "the median is 7", "median = 7", "= 7"],
  "Work out 7² − 5.": ["44", "44.", "= 44", "answer 44", "ans 44"],
};
const WRONG: Record<string, string> = {
  "Name the part of the cell where aerobic respiration takes place.": "nucleus",
  "State the unit of electrical resistance.": "volt",
  "Name one noble gas.": "oxygen",
  "Solve 3x + 7 = 22": "15",
  "Work out 15% of 240.": "360",
  "Write down a prime number between 20 and 30.": "25",
  "Find the next term: 2, 5, 10, 17, …": "25",
  "Work out 7² − 5.": "34",
  "What is the chemical symbol for sodium?": "So",
  "Expand and simplify (x + 3)(x + 2)": "x^2+6",
  "Work out the median of 3, 9, 4, 7, 12.": "17",
  "Name the gas produced when a metal reacts with an acid.": "oxygen",
};

describe("starter question bank", () => {
  const all = SEED_PAPERS.flatMap((p) => p.questions);
  const toPoints = (sq: (typeof all)[number]) => sq.pts.map((p, i) => pt(i + 1, p.re, p.m ?? 1));

  it("has at least seven questions per paper", () => {
    for (const p of SEED_PAPERS) expect(p.questions.length).toBeGreaterThanOrEqual(7);
  });
  it("has phrasings written for every question", () => {
    for (const sq of all) expect(CORRECT[sq.q], sq.q).toBeDefined();
  });
  for (const sq of SEED_PAPERS.flatMap((p) => p.questions)) {
    it(`marks correct phrasings: ${sq.q}`, () => {
      for (const phrase of CORRECT[sq.q] ?? []) {
        const r = markAnswer({ marks: sq.marks, noSpaces: !!sq.ns }, toPoints(sq), phrase);
        expect(r.marks, `"${phrase}"`).toBe(sq.marks);
      }
    });
    if (WRONG[sq.q]) {
      it(`does not mark a wrong answer: ${sq.q}`, () => {
        expect(markAnswer({ marks: sq.marks, noSpaces: !!sq.ns }, toPoints(sq), WRONG[sq.q]).marks).toBe(0);
      });
    }
  }
  it("patterns all compile", () => {
    for (const sq of all) for (const p of sq.pts) for (const re of p.re) expect(() => new RegExp(re)).not.toThrow();
  });
});
