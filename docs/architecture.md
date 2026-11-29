# SlotsyncApi: architecture and design decisions

Scope: what is **built today** (accounts, sessions, RBAC, consultant applications, admin, docs, tests). Bookings are not built yet (see `learning-plan.md`).

## 1. System overview

```text
Browser (SlotsyncWeb, React + RTK Query)
   |  HTTPS, JSON, HttpOnly cookie `sid`, CORS allow-list
   v
Express 5 API  ──>  libSQL client  ──>  SQLite file (local) | Turso (production)
```

- Two repositories: `SlotsyncWeb` (frontend) and `SlotsyncApi` (backend), joined by CORS + cookies.
- The API is stateless apart from the database: sessions live in a table, so any instance can serve any request.

## 2. Layering

```text
routes (HTTP only: parse, call service, shape response)
  -> service (business rules, transactions)
    -> repository (the only place that writes SQL)
      -> db client (libSQL)
```

- `createApp({ db, env, logger })` is a factory with manual dependency injection. Tests build a real app against a throwaway SQLite file, with no mocking of the database.
- Cross-cutting middleware: `requestId`, `pino-http`, `helmet`, `cors`, `originCheck`, `rateLimit`, `requireAuth`, `requirePermission`, central `errorHandler`.

## 3. Data model (`migrations/001_auth_rbac.sql`)

| Table | Purpose |
| :-- | :-- |
| `users` | account, Argon2id password hash, status (active / suspended) |
| `user_roles` | roles per user (`customer`, `consultant`, `admin`) |
| `sessions` | SHA-256 hash of the session token, user, expiry; indexed by user and expiry |
| `consultant_applications` | customer -> consultant request with status pending / approved / rejected |

SQLite `STRICT` tables, foreign keys on, plain `.sql` migrations applied in order and recorded in a migrations table.

## 4. Authentication

- **Passwords:** Argon2id. Never logged, never returned.
- **Sessions, not JWT:** a random token goes in an `HttpOnly` cookie; only its SHA-256 hash is stored. A database leak therefore does not give attackers usable session tokens, and sessions can be revoked instantly (suspend user, change password).
- **Session fixation:** a new session is issued on every login.
- **Password change** signs out the user's other devices.
- **Cookie flags:** `HttpOnly`, `Secure` in production (or when `SameSite=None`), `SameSite` configurable.
- **Rate limiting** on login and signup (in-memory; see limitations).

## 5. Authorization (RBAC)

- Roles map to permissions in one table (`ROLE_PERMISSIONS`). Routes declare a permission (`requirePermission('consultant_application:create')`) instead of checking role names, so adding a role is a data change.
- Roles can never be chosen at signup. Customers **apply**; an admin **approves**; approval inserts the role and updates the application in **one transaction**.
- Admins are seeded from the command line, never created through the API.
- Status codes: `401` not logged in, `403` wrong role or suspended.

## 6. Browser security model

- **CORS:** explicit allow-list from `CORS_ORIGINS` with `credentials: true`. `*` is impossible (browsers reject it with credentials).
- **CSRF:** `SameSite` cookie plus an `Origin` check on state-changing `/api` requests (defence in depth), and JSON-only bodies.
- **Headers:** Helmet with CSP; HSTS only in production. Swagger UI mounts before Helmet because it needs a looser CSP.
- **Cookies across sites:** the hard part of deployment. Different registrable domains (`x.vercel.app` vs `y.onrender.com`) need `SameSite=None; Secure`, which Safari/Brave/strict Firefox may block. The recommended fix is proxying `/api` through the frontend host so the browser sees one origin.

## 7. Errors and observability

- One error shape: `{ error: { code, message, requestId } }`. Zod validation on every input. 500s never leak internals.
- `X-Request-Id` on every response (exposed via CORS) and in every log line, so a user report can be traced.
- Logs: one line per request, e.g. `POST /api/v1/auth/login 401 96ms`; level `warn` for 4xx, `error` for 5xx; no headers or cookies logged; `/health` and Swagger assets skipped.
- `GET /health` (liveness) and `GET /ready` (checks the database).

## 8. API documentation

OpenAPI 3.0.3 generated from the same Zod schemas that validate requests, served as Swagger UI at `/docs` and JSON at `/openapi.json`. A test validates the spec and asserts every route is documented, so docs cannot silently drift.

## 9. Testing

33 integration tests (Vitest + Supertest) against a real SQLite file: signup/login/logout, session behaviour, RBAC matrix, suspension revoking sessions, CORS preflight and rejection, docs, error format. CI runs typecheck, lint and tests.

## 10. Deployment

Render web service + Turso database, configured by environment variables (validated by Zod at boot; the process refuses to start on bad config). Migrations run on boot. First admin is created once with `seed:admin:prod`. Graceful shutdown on SIGTERM.

## 11. Known limitations (honest list)

- Rate limiting is in-memory: per instance, resets on restart. A multi-instance setup needs Redis.
- Expired sessions are rejected but not yet purged by a background job.
- No email verification or password reset yet.
- No bookings, availability or payments yet.
- Render free tier sleeps after inactivity (cold starts). See `limitations.md`.
