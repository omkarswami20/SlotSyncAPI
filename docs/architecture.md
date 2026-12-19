# SlotsyncApi: architecture and design decisions

Scope: what is **built today** (accounts, sessions, RBAC, consultant applications, admin, services, availability, bookings, docs, tests). Booking rules are in `booking-design.md`.

## 1. System overview

```text
Browser (SlotsyncWeb, React + RTK Query)
   |  HTTPS, JSON, HttpOnly cookie `sid`, CORS allow-list
   v
Express 5 API  ──>  libSQL client  ──>  SQLite file (local) | Turso (production)
```

- Two repositories: `SlotsyncWeb` (frontend) and `SlotsyncApi` (backend), joined by CORS + cookies.
- The API is stateless apart from the database: sessions live in a table, so any instance can serve any request.

## 2. Layering and plugins

```text
routes (HTTP only: parse, call service, shape response)
  -> service (business rules, transactions)
    -> repository (the only place that writes SQL)
      -> db client (libSQL)
```

- **Every feature is a plugin.** `src/modules/<name>/index.ts` exports an `AppModule` (`name`, optional `path`, `setup(ctx)`). `setup` builds the module's repository, service and router, shares things with `ctx.provide('key', value)`, and reads other modules' things with `ctx.use('key')`. It can also register a background job with `ctx.job(...)`.
- `src/modules/index.ts` lists all plugins in setup order. `server.ts` passes that list to `createApp({ db, env, logger, modules })`, which only builds Express and mounts what the plugins return under `/api/v1`. Using something that no earlier module provides fails at startup with a clear message.
- `src/core/plugin.ts` is the contract. Shared keys are declared by the module that owns them (`declare module` augmentation), so the core knows no features.
- Tests build a real app against a throwaway SQLite file, with no mocking of the database.

Dependency rules, enforced by ESLint (`no-restricted-imports`):

| From | May not import |
| :-- | :-- |
| `modules/*/routes.ts` | any `repository.ts` (routes call services) |
| any module file | another module's `repository.ts` (use that module's service) |
| `common/**` | anything in `modules/**` (infrastructure never depends on a feature) |

```text
src/
  server.ts, app.ts        entry point; Express app factory
  core/plugin.ts           plugin contract and loader
  common/                  errors, types, time zone helpers, middleware (auth, RBAC, errors, rate limit ...)
  config/ db/              env, libSQL client, transactions, migration runner
  modules/                 users, auth, consultants, services, availability, bookings, admin
  openapi/                 OpenAPI document and Swagger UI router
  scripts/                 migrate, seed:admin
```

## 3. Data model (`migrations/`)

| Table | Purpose |
| :-- | :-- |
| `users` | account, Argon2id password hash, status (active / suspended) |
| `user_roles` | roles per user (`customer`, `consultant`, `admin`) |
| `sessions` | SHA-256 hash of the session token, user, expiry; indexed by user and expiry |
| `consultant_applications` | customer -> consultant request with status pending / approved / rejected |
| `consultant_profiles` | a consultant's IANA time zone |
| `services` | what a consultant offers: name and duration |
| `availability_rules` | weekly working hours as local minutes, overlap guarded by a trigger |
| `bookings` | UTC start/end, confirmed or cancelled, double-booking guarded by a trigger |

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
