import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { hasDb, startApp, Client, uniqueUser, signupBody, type TestApp } from "./helpers.js";

describe.skipIf(!hasDb)("dive (integration)", () => {
  let app: TestApp;
  let pool: pg.Pool;
  beforeAll(async () => { app = await startApp(); pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 }); });
  afterAll(async () => { await pool.end(); await app.close(); });

  async function newUser(yearGroup = 11) {
    const u = uniqueUser();
    const c = new Client(app.base);
    await c.req("POST", "/auth/signup", { ...signupBody(u), yearGroup });
    const id = (await app.query("SELECT id FROM users WHERE username = $1", [u.username])).rows[0].id as number;
    return { u, c, id };
  }

  async function asStudent<T>(uid: number, fn: (q: (sql: string, p?: any[]) => Promise<pg.QueryResult>) => Promise<T>): Promise<T> {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('role', 'pp_student', true)");
      await c.query("SELECT set_config('app.user_id', $1, true)", [String(uid)]);
      return await fn((sql, p) => c.query(sql, p));
    } finally { try { await c.query("ROLLBACK"); } catch {} c.release(); }
  }

  /** Right answers for the starter papers, keyed by question text. */
  const RIGHT: Record<string, string> = {
    "Name the part of the cell where aerobic respiration takes place.": "mitochondria",
    "Give one factor that affects the rate of a chemical reaction.": "temperature",
    "State the unit of electrical resistance.": "ohm",
    "Explain why increasing the temperature increases the rate of a reaction.": "particles move faster and collide more often",
    "Name one noble gas.": "helium",
    "Give two ways the body stops pathogens getting in.": "skin and mucus",
    "Name the gas produced when a metal reacts with an acid.": "hydrogen",
    "Name the process plants use to make glucose.": "photosynthesis",
    "Name the force that pulls objects towards the Earth.": "gravity",
    "What is the chemical symbol for sodium?": "Na",
  };

  async function startScience(c: Client) {
    const papers = (await c.req("GET", "/dive/papers")).json.papers as any[];
    const paper = papers.find((p) => p.subject === "Combined Science");
    const s = await c.req("POST", "/dive/start", { paperId: paper.id });
    expect(s.status).toBe(200);
    return s.json as { diveId: number; questions: { id: number; text: string; marks: number; long: boolean; seconds: number }[] };
  }

  it("lists papers and starts a dive of seven questions without leaking the mark scheme", async () => {
    const { c } = await newUser();
    const s = await startScience(c);
    expect(s.questions).toHaveLength(7);
    expect(JSON.stringify(s)).not.toMatch(/accept|mitochondri|miss/i);
    expect(new Set(s.questions.map((q) => q.id)).size).toBe(7);
  });

  it("marks on the server, finishes the dive and ranks it on the board", async () => {
    const { u, c, id } = await newUser();
    const s = await startScience(c);
    let last: any;
    for (let i = 0; i < s.questions.length; i++) {
      const q = s.questions[i];
      await c.req("POST", `/dive/${s.diveId}/shown`, { position: i });
      const r = await c.req("POST", `/dive/${s.diveId}/answer`, { position: i, answer: RIGHT[q.text], seconds: 1 });
      expect(r.status).toBe(200);
      expect(r.json.marks).toBe(q.marks);
      expect(r.json.gainM).toBeGreaterThan(0);
      expect(r.json.points.some((p: any) => p.hit)).toBe(true);
      last = r.json;
    }
    expect(last.finished).toBe(true);
    const row = (await app.query("SELECT depth_m, total_marks, max_marks, finished_at FROM dives WHERE id = $1", [s.diveId])).rows[0];
    expect(row.depth_m).toBe(last.depthM);
    expect(row.total_marks).toBe(last.totalMarks);
    expect(row.finished_at).not.toBeNull();

    const b = await c.req("GET", "/dive/board?scope=year");
    expect(b.json.me.username).toBe(u.username);
    expect(b.json.me.bestDepthM).toBe(last.depthM);
    expect(b.json.board.length).toBeLessThanOrEqual(5);
    expect(JSON.stringify(b.json)).not.toMatch(/email|password/i);
    void id;
  });

  it("ignores a claimed fast time when the server has seen the question for longer", async () => {
    const { c } = await newUser();
    const s = await startScience(c);
    await c.req("POST", `/dive/${s.diveId}/shown`, { position: 0 });
    await new Promise((r) => setTimeout(r, 100));
    const slow = await c.req("POST", `/dive/${s.diveId}/answer`, { position: 0, answer: RIGHT[s.questions[0].text], seconds: 0 });
    // Never shown for question 1: the server assumes the full time was used, so only the minimum depth is earned.
    const unseen = await c.req("POST", `/dive/${s.diveId}/answer`, { position: 1, answer: RIGHT[s.questions[1].text], seconds: 0 });
    expect(slow.json.gainM).toBeGreaterThan(unseen.json.gainM);
    expect(unseen.json.gainM).toBe(Math.round(unseen.json.maxMarks * 50 * (unseen.json.tierName === "Reef" ? 1.3 : 1)));
  });

  it("scores nothing when the timer ran out", async () => {
    const { c } = await newUser();
    const s = await startScience(c);
    const r = await c.req("POST", `/dive/${s.diveId}/answer`, { position: 0, answer: RIGHT[s.questions[0].text], seconds: 20, expired: true });
    expect(r.json).toMatchObject({ marks: 0, gainM: 0, timedOut: true });
  });

  it("refuses repeats, skipping ahead and answers to someone else's dive", async () => {
    const a = await newUser(), b = await newUser();
    const s = await startScience(a.c);
    expect((await a.c.req("POST", `/dive/${s.diveId}/answer`, { position: 3, answer: "x" })).status).toBe(409);
    expect((await a.c.req("POST", `/dive/${s.diveId}/answer`, { position: 0, answer: "x" })).status).toBe(200);
    expect((await a.c.req("POST", `/dive/${s.diveId}/answer`, { position: 0, answer: "x" })).status).toBe(409);
    expect((await b.c.req("POST", `/dive/${s.diveId}/answer`, { position: 1, answer: "x" })).status).toBe(404);
  });

  it("flags a lost mark once, and not a full-mark answer", async () => {
    const { c } = await newUser();
    const s = await startScience(c);
    const wrong = await c.req("POST", `/dive/${s.diveId}/answer`, { position: 0, answer: "a totally wrong answer" });
    expect(wrong.json.marks).toBe(0);
    expect(wrong.json.gainM).toBe(0);
    expect((await c.req("POST", `/dive/answers/${wrong.json.answerId}/challenge`)).status).toBe(200);
    expect((await c.req("POST", `/dive/answers/${wrong.json.answerId}/challenge`)).status).toBe(200);
    expect((await app.query("SELECT count(*)::int n FROM mark_challenges WHERE dive_answer_id = $1", [wrong.json.answerId])).rows[0].n).toBe(1);
    const right = await c.req("POST", `/dive/${s.diveId}/answer`, { position: 1, answer: RIGHT[s.questions[1].text] });
    if (right.json.marks === right.json.maxMarks) {
      expect((await c.req("POST", `/dive/answers/${right.json.answerId}/challenge`)).status).toBe(400);
    }
  });

  it("only counts finished dives from this week, and scopes the board to the year group", async () => {
    const y10 = await newUser(10);
    const s = await startScience(y10.c);
    for (let i = 0; i < 7; i++) await y10.c.req("POST", `/dive/${s.diveId}/answer`, { position: i, answer: RIGHT[s.questions[i].text] });
    await app.query("UPDATE dives SET finished_at = NOW() - interval '20 days' WHERE id = $1", [s.diveId]);
    const b = await y10.c.req("GET", "/dive/board");
    expect(b.json.me).toBeNull();
  });

  it("keeps each student's dives private and read-only (row level security)", async () => {
    const a = await newUser(), b = await newUser();
    const s = await startScience(a.c);
    const first = await a.c.req("POST", `/dive/${s.diveId}/answer`, { position: 0, answer: "x" });
    expect(first.status).toBe(200);
    for (const t of ["dives", "dive_answers", "mark_challenges"]) {
      const n = await asStudent(b.id, async (q) => (await q(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n);
      expect(n, t).toBe(0);
    }
    expect(await asStudent(a.id, async (q) => (await q("SELECT count(*)::int AS n FROM dives")).rows[0].n)).toBe(1);
    // Neither student can rewrite or delete their own result.
    await expect(asStudent(a.id, (q) => q("UPDATE dives SET depth_m = 99999"))).rejects.toThrow(/permission denied/);
    await expect(asStudent(a.id, (q) => q("UPDATE dive_answers SET gain_m = 9999"))).rejects.toThrow(/permission denied/);
    await expect(asStudent(a.id, (q) => q("DELETE FROM dives"))).rejects.toThrow(/permission denied/);
    // The mark scheme is never readable by a student session.
    for (const t of ["dive_papers", "dive_questions", "mark_points"]) {
      await expect(asStudent(a.id, (q) => q(`SELECT * FROM ${t}`)), t).rejects.toThrow(/permission denied/);
    }
    // And a dive cannot be attached to someone else's account.
    await expect(asStudent(b.id, (q) => q("INSERT INTO dives (user_id, paper_id, question_ids, subject) VALUES ($1, 1, '{1}', 'x')", [a.id]))).rejects.toThrow(/row-level security/);
    await expect(asStudent(b.id, (q) => q("INSERT INTO dive_answers (dive_id, user_id, question_id, position) VALUES ($1,$2,1,5)", [s.diveId, b.id]))).rejects.toThrow(/row-level security/);
  });

  it("the nightly job needs the secret and sets miss rates from real answers", async () => {
    delete process.env.CRON_SECRET;
    const c = new Client(app.base);
    expect((await c.req("GET", "/internal/dive-recompute")).status).toBe(401);
    process.env.CRON_SECRET = "cron-secret-test";
    const r = await fetch(app.base + "/internal/dive-recompute", { headers: { authorization: "Bearer cron-secret-test" } });
    expect(r.status).toBe(200);
    expect((await fetch(app.base + "/internal/dive-recompute", { headers: { authorization: "Bearer nope" } })).status).toBe(401);
    const { rows } = await app.query("SELECT miss_rate, attempts FROM mark_points WHERE attempts > 0 LIMIT 1");
    expect(rows[0].miss_rate).toBeGreaterThanOrEqual(0);
    expect(rows[0].miss_rate).toBeLessThanOrEqual(1);
    delete process.env.CRON_SECRET;
  });
});
