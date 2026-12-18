import pg from "pg";
import { AsyncLocalStorage } from "node:async_hooks";
import { decryptEmail, emailHash } from "./lib/emailCrypto.js";
import { createHash } from "node:crypto";
import { applyRls, buildRlsStatements, STUDENT_ROLE } from "./rls.js";
import { seedExemplars } from "./lib/exemplarSeed.js";
import { seedDivePapers } from "./lib/dive/seed.js";
const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Keep this small on serverless hosts (PG_POOL_MAX=3 on Vercel): every
  // instance has its own pool, and the database caps total connections.
  max: Number(process.env.PG_POOL_MAX) || 10,
  idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS) || 10_000,
  // Set DATABASE_SSL_STRICT=true once the database's certificate chain is trusted,
  // to verify the server certificate instead of only encrypting the connection.
  ssl: process.env.NODE_ENV === "production"
    ? { rejectUnauthorized: process.env.DATABASE_SSL_STRICT === "true" }
    : false,
});

export type Q = (text: string, params?: any[]) => Promise<pg.QueryResult>;

/**
 * Row Level Security scope. While a signed-in request is running (see requireAuth),
 * `query()` and `withTransaction()` run as the low-privilege `pp_student` role with
 * `app.user_id` set, so Postgres itself only returns that student's rows.
 * Set RLS_ENFORCE=false to switch this off (emergency rollback only).
 */
const userScope = new AsyncLocalStorage<{ userId: number }>();
const rlsEnforced = () => process.env.RLS_ENFORCE !== "false";

export function runAsUser<T>(userId: number, fn: () => T): T {
  return userScope.run({ userId }, fn);
}

async function beginScoped(client: pg.PoolClient, userId: number): Promise<void> {
  await client.query("BEGIN");
  // set_config(..., true) is transaction-local, like SET LOCAL.
  await client.query(
    "SELECT set_config('role', $1, true), set_config('app.user_id', $2, true)",
    [STUDENT_ROLE, String(userId)],
  );
}

function currentScope(): { userId: number } | undefined {
  return rlsEnforced() ? userScope.getStore() : undefined;
}

/** Runs as the student of the current request when there is one, else as the server. */
export async function query(text: string, params?: any[]): Promise<pg.QueryResult> {
  const scope = currentScope();
  if (!scope) return pool.query(text, params);
  const client = await pool.connect();
  try {
    await beginScoped(client, scope.userId);
    const result = await client.query(text, params);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch {}
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Always runs as the server, never row-restricted. Use only for things that are
 * not one student's data: login, signup, sessions, reset tokens, admin stats,
 * duplicate-email checks.
 */
export async function systemQuery(text: string, params?: any[]): Promise<pg.QueryResult> {
  return pool.query(text, params);
}

async function transaction<T>(scope: { userId: number } | undefined, fn: (q: Q) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    if (scope) await beginScoped(client, scope.userId);
    else await client.query("BEGIN");
    const result = await fn((text, params) => client.query(text, params));
    await client.query("COMMIT");
    return result;
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch {}
    throw e;
  } finally {
    client.release();
  }
}

/** Run `fn` inside a single transaction on one connection; rolls back on error. Scoped like `query()`. */
export function withTransaction<T>(fn: (q: Q) => Promise<T>): Promise<T> {
  return transaction(currentScope(), fn);
}

/** Same, but always as the server. */
export function withSystemTransaction<T>(fn: (q: Q) => Promise<T>): Promise<T> {
  return transaction(undefined, fn);
}

/**
 * Creates/migrates the schema. Serialised with a Postgres advisory lock because
 * concurrent `CREATE TABLE IF NOT EXISTS` on an empty database can fail with a
 * pg_type duplicate-key error (two instances starting together, or parallel test
 * workers). Whoever waits on the lock then finds everything already in place.
 */
export async function initDb(): Promise<void> {
  // Fast path: the schema and RLS were already set up by this exact code. Skipping
  // the DDL matters on serverless hosts, where every new instance calls initDb():
  // re-running ALTER TABLE / CREATE POLICY takes table locks that can deadlock
  // with live requests on other instances.
  if (await schemaIsCurrent()) return;
  const lockClient = await pool.connect();
  try {
    await lockClient.query("SELECT pg_advisory_lock(727274)");
    if (!(await schemaIsCurrent())) {
      await runInit();
      await pool.query(
        `INSERT INTO schema_meta (id, version, applied_at) VALUES (1, $1, NOW())
         ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, applied_at = NOW()`,
        [schemaVersion()],
      );
    }
  } finally {
    try { await lockClient.query("SELECT pg_advisory_unlock(727274)"); } catch {}
    lockClient.release();
  }
}

/** Changes whenever the schema/RLS setup code or RLS_ENFORCE changes, so a new deploy re-runs it once. */
function schemaVersion(): string {
  return createHash("sha256")
    .update(runInit.toString())
    .update(buildRlsStatements().join("\n"))
    .update(String(rlsEnforced()))
    .digest("hex");
}

async function schemaIsCurrent(): Promise<boolean> {
  try {
    const { rows } = await pool.query("SELECT version FROM schema_meta WHERE id = 1");
    return rows[0]?.version === schemaVersion();
  } catch {
    return false; // schema_meta does not exist yet
  }
}

async function runInit(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_meta (
      id INTEGER PRIMARY KEY,
      version TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      email_encrypted TEXT NOT NULL,
      year_group INTEGER NOT NULL,
      school_urn TEXT NOT NULL DEFAULT '13936742',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      username_updated_at TIMESTAMPTZ,
      email_updated_at TIMESTAMPTZ,
      points INTEGER NOT NULL DEFAULT 0,
      avatar INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      subject_name TEXT NOT NULL,
      exam_board TEXT NOT NULL,
      tier TEXT NOT NULL DEFAULT 'core'
    );

    CREATE TABLE IF NOT EXISTS pathways (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      subject TEXT NOT NULL,
      content TEXT NOT NULL,
      pathway_number INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_opened_at TIMESTAMPTZ,
      questions TEXT,
      resume_number INTEGER,
      completed_topic_prefixes TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS quiz_results (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      topic_id TEXT NOT NULL,
      topic_desc TEXT NOT NULL DEFAULT '',
      correct INTEGER NOT NULL DEFAULT 0,
      timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      subject TEXT NOT NULL DEFAULT '',
      quiz_session_id TEXT NOT NULL DEFAULT '',
      pathway_id INTEGER,
      marks_awarded INTEGER NOT NULL DEFAULT 0,
      marks_available INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS calendar_entries (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      subject TEXT NOT NULL,
      day_of_week INTEGER NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 60
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      token_hash TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL
    );

    CREATE TABLE IF NOT EXISTS activity_log (
      id SERIAL PRIMARY KEY,
      event_type TEXT NOT NULL,
      user_id INTEGER,
      username TEXT NOT NULL DEFAULT '',
      timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS exams (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      subject TEXT NOT NULL,
      exam_date DATE NOT NULL,
      priority TEXT NOT NULL DEFAULT 'red',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS exam_papers (
      id SERIAL PRIMARY KEY,
      exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      pathway_id INTEGER,
      topic_ids TEXT NOT NULL DEFAULT '[]',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS pathway_sources (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      pathway_id INTEGER NOT NULL REFERENCES pathways(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS ai_usage_log (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ai_provider TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      stage TEXT NOT NULL DEFAULT 'unknown'
    );
  `);
  // Shared counters for login lockouts and AI rate limits (see lib/throttle.ts).
  // In Postgres, not memory, so they hold across serverless instances.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS throttle_counters (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      first_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  // Migrations — safe to re-run on existing installations
  try { await pool.query("CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id)"); } catch {}
  // Existing accounts count as verified; only new signups can be unverified (see REQUIRE_EMAIL_VERIFICATION).
  try { await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT TRUE"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS email_hash TEXT"); } catch {}
  try { await pool.query(`
    CREATE TABLE IF NOT EXISTS email_verification_tokens (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL,
      email_encrypted TEXT NOT NULL,
      email_hash TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL
    )
  `); } catch {}
  try { await pool.query("CREATE INDEX IF NOT EXISTS email_verification_tokens_hash_idx ON email_verification_tokens(token_hash)"); } catch {}
  try { await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub TEXT"); } catch {}
  try { await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_uq ON users(google_sub) WHERE google_sub IS NOT NULL"); } catch {}
  await backfillEmailHashes();
  // If duplicate addresses already exist this fails harmlessly; signup/email-change
  // still reject duplicates in code.
  try { await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS users_email_hash_uq ON users(email_hash) WHERE email_hash IS NOT NULL"); } catch {}
  try { await pool.query("ALTER TABLE exam_papers ADD COLUMN IF NOT EXISTS pathway_id INTEGER"); } catch {}
  try { await pool.query("ALTER TABLE exam_papers ADD COLUMN IF NOT EXISTS topic_ids TEXT NOT NULL DEFAULT '[]'"); } catch {}
  try { await pool.query("CREATE INDEX IF NOT EXISTS pathway_sources_pathway_idx ON pathway_sources(pathway_id, user_id)"); } catch {}
  try { await pool.query("ALTER TABLE pathway_sources ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'text'"); } catch {}
  try { await pool.query("ALTER TABLE pathway_sources ADD COLUMN IF NOT EXISTS original_filename TEXT"); } catch {}
  try { await pool.query("ALTER TABLE pathway_sources ADD COLUMN IF NOT EXISTS page_count INTEGER"); } catch {}
  try { await pool.query("ALTER TABLE pathway_sources ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ"); } catch {}
  try { await pool.query("UPDATE subjects SET exam_board = 'AQA' WHERE subject_name = 'Computer Science' AND exam_board = 'OCR'"); } catch {}
  try { await pool.query("CREATE INDEX IF NOT EXISTS ai_usage_log_user_ts_idx ON ai_usage_log(user_id, timestamp)"); } catch {}
  try { await pool.query(`
    CREATE TABLE IF NOT EXISTS source_quizzes (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      pathway_id INTEGER NOT NULL REFERENCES pathways(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      source_ids JSONB NOT NULL DEFAULT '[]',
      questions JSONB NOT NULL DEFAULT '[]',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `); } catch {}
  try { await pool.query("CREATE INDEX IF NOT EXISTS source_quizzes_user_pathway_idx ON source_quizzes(user_id, pathway_id)"); } catch {}
  try { await pool.query("ALTER TABLE pathways ADD COLUMN IF NOT EXISTS pathway_number INTEGER"); } catch {}
  // Dive (game mode). Papers, questions and mark points hold the answers, so only the server
  // reads them (system-only in rls.ts). dives, dive_answers and mark_challenges belong to one student.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS dive_papers (
      id SERIAL PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      subject TEXT NOT NULL,
      name TEXT NOT NULL,
      board TEXT NOT NULL DEFAULT 'AQA',
      active BOOLEAN NOT NULL DEFAULT TRUE
    );
    CREATE TABLE IF NOT EXISTS dive_questions (
      id SERIAL PRIMARY KEY,
      paper_id INTEGER NOT NULL REFERENCES dive_papers(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0,
      question_text TEXT NOT NULL,
      marks INTEGER NOT NULL DEFAULT 1,
      is_long BOOLEAN NOT NULL DEFAULT FALSE,
      no_spaces BOOLEAN NOT NULL DEFAULT FALSE
    );
    CREATE TABLE IF NOT EXISTS mark_points (
      id SERIAL PRIMARY KEY,
      question_id INTEGER NOT NULL REFERENCES dive_questions(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      accept TEXT[] NOT NULL DEFAULT '{}',
      marks INTEGER NOT NULL DEFAULT 1,
      miss_rate DOUBLE PRECISION NOT NULL DEFAULT 0.55,
      attempts INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS dives (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      paper_id INTEGER NOT NULL REFERENCES dive_papers(id),
      question_ids INTEGER[] NOT NULL,
      subject TEXT NOT NULL,
      total_marks INTEGER NOT NULL DEFAULT 0,
      max_marks INTEGER NOT NULL DEFAULT 0,
      depth_m INTEGER NOT NULL DEFAULT 0,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      finished_at TIMESTAMPTZ,
      shown_at TIMESTAMPTZ,
      shown_pos INTEGER
    );
    CREATE TABLE IF NOT EXISTS dive_answers (
      id SERIAL PRIMARY KEY,
      dive_id INTEGER NOT NULL REFERENCES dives(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES dive_questions(id),
      position INTEGER NOT NULL,
      answer_text TEXT NOT NULL DEFAULT '',
      marks INTEGER NOT NULL DEFAULT 0,
      max_marks INTEGER NOT NULL DEFAULT 1,
      points_hit INTEGER[] NOT NULL DEFAULT '{}',
      tier INTEGER NOT NULL DEFAULT -1,
      seconds DOUBLE PRECISION NOT NULL DEFAULT 0,
      gain_m INTEGER NOT NULL DEFAULT 0,
      challenged BOOLEAN NOT NULL DEFAULT FALSE,
      answered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (dive_id, position)
    );
    CREATE TABLE IF NOT EXISTS mark_challenges (
      id SERIAL PRIMARY KEY,
      dive_answer_id INTEGER NOT NULL UNIQUE REFERENCES dive_answers(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','upheld','rejected')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      resolved_at TIMESTAMPTZ
    );
  `);
  try { await pool.query("CREATE INDEX IF NOT EXISTS dive_questions_paper_idx ON dive_questions(paper_id)"); } catch {}
  try { await pool.query("CREATE INDEX IF NOT EXISTS mark_points_question_idx ON mark_points(question_id)"); } catch {}
  try { await pool.query("CREATE INDEX IF NOT EXISTS dives_user_finished_idx ON dives(user_id, finished_at)"); } catch {}
  try { await pool.query("CREATE INDEX IF NOT EXISTS dive_answers_dive_idx ON dive_answers(dive_id)"); } catch {}
  // Question sourcing: real past-paper exemplars, and a provenance record for each generated question.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS question_exemplars (
      id SERIAL PRIMARY KEY,
      board TEXT NOT NULL,
      subject TEXT NOT NULL,
      topic_code TEXT,
      topic TEXT NOT NULL,
      source TEXT NOT NULL,
      marks INTEGER NOT NULL,
      structure TEXT NOT NULL,
      command_words TEXT[] NOT NULL DEFAULT '{}',
      licence TEXT NOT NULL DEFAULT 'paraphrase' CHECK (licence IN ('paraphrase','permission','open')),
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (board, subject, source, topic)
    );
    CREATE TABLE IF NOT EXISTS generated_questions (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      board TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      topic TEXT NOT NULL DEFAULT '',
      question_text TEXT NOT NULL,
      marks INTEGER,
      exemplar_ids INTEGER[] NOT NULL DEFAULT '{}',
      grounded BOOLEAN NOT NULL DEFAULT FALSE,
      max_overlap DOUBLE PRECISION NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'unreviewed' CHECK (status IN ('unreviewed','approved','rejected')),
      model TEXT NOT NULL,
      prompt_version TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  // Real past-paper questions with their mark schemes. Only 'approved' rows are served to students.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS past_questions (
      id SERIAL PRIMARY KEY,
      board TEXT NOT NULL,
      subject TEXT NOT NULL,
      topic_code TEXT,
      topic TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL,
      paper_url TEXT NOT NULL DEFAULT '',
      mark_scheme_url TEXT NOT NULL DEFAULT '',
      question_text TEXT NOT NULL,
      marks INTEGER NOT NULL,
      mark_scheme TEXT NOT NULL,
      needs_figure BOOLEAN NOT NULL DEFAULT FALSE,
      licence TEXT NOT NULL DEFAULT 'unconfirmed' CHECK (licence IN ('unconfirmed','permission','open')),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
      check_status TEXT NOT NULL DEFAULT 'unchecked' CHECK (check_status IN ('unchecked','pass','fail')),
      check_notes TEXT NOT NULL DEFAULT '',
      checked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (board, subject, source)
    );
    CREATE TABLE IF NOT EXISTS past_question_seen (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      past_question_id INTEGER NOT NULL REFERENCES past_questions(id) ON DELETE CASCADE,
      seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, past_question_id)
    );
  `);
  try { await pool.query("CREATE INDEX IF NOT EXISTS past_questions_lookup_idx ON past_questions(board, subject) WHERE status = 'approved'"); } catch {}
  try { await pool.query("CREATE INDEX IF NOT EXISTS question_exemplars_lookup_idx ON question_exemplars(board, subject) WHERE active"); } catch {}
  try { await pool.query("CREATE INDEX IF NOT EXISTS generated_questions_status_idx ON generated_questions(status, created_at)"); } catch {}
  await seedExemplars((text, params) => pool.query(text, params));
  await seedDivePapers((text, params) => pool.query(text, params));
  // Row Level Security last, once every table exists. Throws (so the server will not
  // start) if the student role cannot be set up, rather than silently running unprotected.
  if (rlsEnforced()) await applyRls(pool);
  else console.warn("RLS_ENFORCE=false: row level security is NOT applied to signed-in requests.");
}

/** Fill in email_hash for accounts created before it existed. Best effort. */
async function backfillEmailHashes(): Promise<void> {
  try {
    const { rows } = await pool.query("SELECT id, email_encrypted FROM users WHERE email_hash IS NULL");
    for (const r of rows) {
      try {
        await pool.query("UPDATE users SET email_hash = $1 WHERE id = $2 AND email_hash IS NULL", [emailHash(decryptEmail(r.email_encrypted)), r.id]);
      } catch (e) { console.warn(`email_hash backfill skipped for user ${r.id}`); }
    }
  } catch (e) { console.warn("email_hash backfill failed:", e); }
}

export async function awardPoints(userId: number, pts: number): Promise<void> {
  if (pts > 0) {
    await query("UPDATE users SET points = points + $1 WHERE id = $2", [pts, userId]);
  }
}

export async function logActivity(
  eventType: "login" | "signup" | "answer",
  userId: number,
  username: string,
): Promise<void> {
  try {
    await query(
      "INSERT INTO activity_log (event_type, user_id, username) VALUES ($1, $2, $3)",
      [eventType, userId, username],
    );
  } catch {}
}
