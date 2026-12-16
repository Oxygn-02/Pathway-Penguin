# Deploying on Vercel + Supabase

The app runs on Vercel as a static frontend plus one Vercel Function that serves every `/api/*` request. The database is Supabase Postgres in London (eu-west-2).

## How it fits together

- `vercel.json` builds the frontend and the API bundle, serves `artifacts/pathway-penguin/dist/public`, sends `/api/*` to `api/index.js` and every other path to `index.html`.
- `api/index.js` loads `artifacts/api-server/dist/vercel.cjs` (built from `src/vercel.ts`). On its first request each instance runs `initDb()` (schema plus Row Level Security), then hands requests to the Express app.
- Login lockouts and AI rate limits are counted in the `throttle_counters` table, so they hold across instances (`src/lib/throttle.ts`).
- `render.yaml` and `src/index.ts` still work for a normal long-running server.

## Environment variables (Vercel → Project → Settings → Environment Variables)

| Name | Value |
| --- | --- |
| `DATABASE_URL` | Supabase **session pooler** connection string (Connect → Session pooler, port 5432). Not the direct connection: it is IPv6 only. Not the transaction pooler: schema setup uses a session advisory lock. |
| `PG_POOL_MAX` | `3` |
| `JWT_SECRET` | long random string |
| `ENCRYPTION_KEY` | exactly 32 characters. Never change it once there are users: it decrypts stored emails. |
| `ADMIN_PASSWORD` | strong password |
| `ANTHROPIC_API_KEY` | from the Anthropic console |
| `APP_DOMAIN` | e.g. `https://pathway-penguin.vercel.app` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in. Redirect URI: `${APP_DOMAIN}/api/auth/google/callback` |
| `RESEND_API_KEY`, `RESEND_FROM` | email sending |
| `REQUIRE_EMAIL_VERIFICATION` | `true` once email sending works |

## Supabase notes

- The database user must be allowed to create roles the first time (`pp_student`). The default `postgres` user is.
- Supabase also exposes the `public` schema through its Data API. The app does not use it. Turn it off (Project Settings → Data API) or revoke `anon` and `authenticated` from the app's tables.
