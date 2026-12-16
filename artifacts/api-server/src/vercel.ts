import type { IncomingMessage, ServerResponse } from "node:http";
import app from "./app.js";
import { initDb } from "./db.js";

/**
 * Entry point for Vercel Functions (see /api/index.js and /vercel.json).
 * Each instance sets up the schema once, on its first request, then hands
 * every request to the Express app. index.ts is the entry for a normal server.
 */
let ready: Promise<void> | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  ready ??= initDb().catch((err) => {
    ready = null; // try again on the next request
    throw err;
  });
  try {
    await ready;
  } catch (err) {
    console.error("Failed to initialise database:", err);
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "The service is starting up. Please try again in a moment." }));
    return;
  }
  (app as unknown as (req: IncomingMessage, res: ServerResponse) => void)(req, res);
}
