import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomBytes } from "node:crypto";
import { hasDb, startApp, Client, uniqueUser, signupBody, type TestApp } from "./helpers.js";

describe.skipIf(!hasDb)("shared throttles in Postgres (integration)", () => {
  let app: TestApp;
  beforeAll(async () => { app = await startApp(); });
  afterAll(async () => { await app.close(); });

  it("counts within a window, reports time left, and clears", async () => {
    const { hit, peek, clear } = await import("../../lib/throttle.js");
    const key = `test:${randomBytes(6).toString("hex")}`;
    expect(await hit(key, 60_000)).toBe(1);
    expect(await hit(key, 60_000)).toBe(2);
    const p = await peek(key, 60_000);
    expect(p?.count).toBe(2);
    expect(p!.secondsLeft).toBeGreaterThan(0);
    expect(p!.secondsLeft).toBeLessThanOrEqual(60);
    await clear(key);
    expect(await peek(key, 60_000)).toBeNull();
  });

  it("restarts the count once the window has passed", async () => {
    const { hit } = await import("../../lib/throttle.js");
    const key = `test:${randomBytes(6).toString("hex")}`;
    await hit(key, 60_000);
    await app.query("UPDATE throttle_counters SET first_at = NOW() - INTERVAL '2 minutes' WHERE key = $1", [key]);
    expect(await hit(key, 60_000)).toBe(1);
  });

  it("locks a login after repeated wrong passwords, kept in the database", async () => {
    const u = uniqueUser();
    const c = new Client(app.base);
    await c.req("POST", "/auth/signup", signupBody(u));
    for (let i = 0; i < 8; i++) {
      const r = await c.req("POST", "/auth/login", { username: u.username, password: "wrong-password-123" });
      expect(r.status).toBe(401);
    }
    const locked = await c.req("POST", "/auth/login", { username: u.username, password: "wrong-password-123" });
    expect(locked.status).toBe(429);
    const rows = await app.query("SELECT count FROM throttle_counters WHERE key LIKE $1", [`lock:loginByAccount:%|${u.username.toLowerCase()}`]);
    expect(rows.rows[0].count).toBeGreaterThanOrEqual(8);
  });
});
