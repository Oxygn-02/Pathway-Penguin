import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { hasDb, startApp, Client, uniqueUser, signupBody, type TestApp } from "./helpers.js";

const PW = "test-admin-password";
const q = (n: number, o: any = {}) => ({
  board: "AQA", subject: "Maths", source: `AQA 8300/1H, June 2023, Q${n}`, topicCode: "A19", topic: "Simultaneous equations",
  paperUrl: "https://example.com/p.pdf", markSchemeUrl: "https://example.com/m.pdf",
  questionText: `Solve the simultaneous equations number ${n}`, marks: 4, markScheme: "M1 A1 x = 2 y = 1", ...o,
});

describe.skipIf(!hasDb)("past questions (integration)", () => {
  let app: TestApp;
  beforeAll(async () => { app = await startApp(); await app.query("DELETE FROM past_questions"); });
  afterAll(async () => { await app.close(); });

  async function student() {
    const u = uniqueUser(); const c = new Client(app.base);
    await c.req("POST", "/auth/signup", signupBody(u));
    return c;
  }
  const admin = new (class { c = () => new Client(app.base); })();

  it("tables exist, exemplars were seeded, and students cannot read the tables directly", async () => {
    const n = (await app.query("SELECT COUNT(*)::int AS n FROM question_exemplars")).rows[0].n;
    expect(n).toBeGreaterThan(100);
    const rls = (await app.query("SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('past_questions','past_question_seen','question_exemplars','generated_questions')")).rows;
    expect(rls).toHaveLength(4);
    expect(rls.every((r: any) => r.relrowsecurity)).toBe(true);
  });

  it("admin endpoints need the admin password", async () => {
    const c = admin.c();
    expect((await c.req("POST", "/admin/past-questions", { password: "wrong", questions: [q(1)] })).status).toBe(403);
    expect((await c.req("GET", "/admin/question-sources")).status).toBe(403);
  });

  it("imports pending questions and rejects bad rows", async () => {
    const c = admin.c();
    const bad = await c.req("POST", "/admin/past-questions", { password: PW, questions: [{ ...q(1), marks: 0 }] });
    expect(bad.status).toBe(400);
    const ok = await c.req("POST", "/admin/past-questions", { password: PW, questions: [q(1), q(2), q(3, { flags: ["needs_figure"] })] });
    expect(ok.json).toMatchObject({ added: 3 });
    const again = await c.req("POST", "/admin/past-questions", { password: PW, questions: [q(1)] });
    expect(again.json).toMatchObject({ added: 0, skippedAsDuplicates: 1 });
  });

  it("serves nothing until a question is approved AND its check passed", async () => {
    const s = await student();
    expect((await s.req("POST", "/past-questions/next", { subject: "Maths", board: "AQA", topic: "Simultaneous equations" })).json.question).toBeNull();
    const ids = (await app.query("SELECT id FROM past_questions ORDER BY id")).rows.map((r: any) => r.id);
    // approved by hand but the check has not passed: still not served
    await admin.c().req("PATCH", `/admin/past-questions/${ids[0]}`, { password: PW, status: "approved" });
    expect((await s.req("POST", "/past-questions/next", { subject: "Maths", board: "AQA", topic: "Simultaneous equations" })).json.question).toBeNull();
    await app.query("UPDATE past_questions SET check_status = 'pass' WHERE id = ANY($1)", [ids]);
    await app.query("UPDATE past_questions SET status = 'approved' WHERE id = ANY($1)", [ids]);
  });

  it("serves a real question with its source and mark scheme, never twice, never one that needs a figure", async () => {
    const s = await student();
    const body = { subject: "Maths", board: "AQA", topic: "Simultaneous equations", topicCode: "A19" };
    const a = (await s.req("POST", "/past-questions/next", body)).json.question;
    const b = (await s.req("POST", "/past-questions/next", body)).json.question;
    expect(a.pastPaper.source).toMatch(/^AQA 8300\/1H, June 2023, Q[12]$/);
    expect(a.answer).toContain("M1 A1");
    expect(a.marks).toBe(4);
    expect(b.pastPaper.id).not.toBe(a.pastPaper.id);
    // Q3 needs a figure, so the pool for this student is exhausted
    expect((await s.req("POST", "/past-questions/next", body)).json.question).toBeNull();
    // a different student still gets one
    const other = await student();
    expect((await other.req("POST", "/past-questions/next", body)).json.question).not.toBeNull();
  });

  it("does not serve another board and requires login", async () => {
    const s = await student();
    expect((await s.req("POST", "/past-questions/next", { subject: "Maths", board: "OCR", topic: "Simultaneous equations" })).json.question).toBeNull();
    expect((await new Client(app.base).req("POST", "/past-questions/next", { subject: "Maths", board: "AQA", topic: "x" })).status).toBe(401);
  });

  it("review queue and coverage report work", async () => {
    const r = await admin.c().req("GET", "/admin/past-questions?status=approved", undefined);
    expect(r.status).toBe(403); // password is sent as a header, so a bare request is refused
    const c = admin.c();
    const withHeader = await fetch(`${app.base}/admin/past-questions?status=approved`, { headers: { "x-admin-password": PW } });
    expect(((await withHeader.json()) as any).rows.length).toBeGreaterThan(0);
    const cov = await fetch(`${app.base}/admin/question-sources`, { headers: { "x-admin-password": PW } });
    const j = (await cov.json()) as any;
    expect(j.coverage.find((x: any) => x.subject === "Maths").exemplars).toBeGreaterThan(100);
  });
});
