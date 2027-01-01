# SlotsyncApi: architecture and design decisions

Scope: what is **built today** (accounts, sessions, RBAC, consultant applications, admin, services, availability, bookings, waitlist, live updates, notifications, metrics, docs, tests). Booking rules are in `booking-design.md`, the reasons for the larger choices in `decisions.md`.

## 1. System overview

```text
Browser (SlotsyncWeb, React + RTK Query)
   |  HTTPS, JSON, HttpOnly cookie `sid`, CORS allow-list
   v
NestJS 12 API  ──>  libSQL client  ──>  SQLite file (local) | Turso (production)
   |  background job, service key
   v
NotiFlow (separate service)  ──>  email
```

- Two repositories: `SlotsyncWeb` (frontend) and `SlotsyncApi` (backend), joined by CORS + cookies.
- The API is stateless apart from the database: sessions live in a table, so any instance can serve any request.

## 2. Modules and layering

```text
controller (HTTP only: validate, call service, shape response)
  -> service (business rules)
    -> repository (the only place that writes SQL)
      -> db client (libSQL)
```

- **One Nest module per feature** in `src/modules/<name>/`. Classes get what they need through the constructor. A module exports only its service, so another feature cannot inject its repository.
- **Core modules** are global: `ConfigModule` (validated env, token `ENV`), `LoggingModule` (pino, token `LOGGER`), `DatabaseModule` (libSQL client, token `DB`; runs the migrations before anyone gets the client, closes it at shutdown), `EventsModule` (`AppEvents`: what changed, inside this process), `MetricsModule` (counters for `/metrics`).
- `app.module.ts` lists the features once and mounts them under `/api/v1` with `RouterModule`. Health stays at the root.
- Services throw `AppError` and know nothing about HTTP requests or responses.
- NestJS runs on Express 5 (`@nestjs/platform-express`). There is no ORM.
- Tests build the real `AppModule` with a replaced `ENV`, against a throwaway SQLite file, with no mocking of the database.

**What happens to a request**

```text
app.setup.ts     request ID -> request log -> docs -> Helmet -> CORS -> JSON body -> cookies -> Origin check
global guards    SessionAuthGuard (401) -> RateLimitGuard (429) -> PermissionsGuard (403)
route            ZodValidationPipe (400) -> controller -> service -> repository
any error        AllExceptionsFilter -> { error: { code, message, details?, requestId } }
```

Dependency rules, enforced by ESLint (`no-restricted-imports`):

| From | May not import |
| :-- | :-- |
| `modules/*/*.controller.ts` | any `*.repository.ts`, or files of another module |
| any module file | another module's `*.repository.ts` (use that module's service) |
| `common/**` | anything in `modules/**` (infrastructure never depends on a feature) |

```text
src/
  server.ts                entry point: start, log, shut down
  app.module.ts            features, global guards, exception filter
  app.setup.ts             middleware in request order
  common/                  errors, types, time zones, permission table, rate limiters,
                           decorators/ guards/ filters/ pipes/ middleware/
  config/ db/ logging/     env, libSQL client + transactions + migrations, pino
  modules/                 users, auth, consultants (applications), directory (public profiles), reviews, earnings, audit, services, availability, bookings, waitlist, live, notifications, admin, ai, health
  events/ metrics/         what changed (in memory), numbers for monitoring
  openapi/                 documentation decorators, response schemas, Swagger UI
  scripts/                 migrate, seed:admin
```

**Choices worth explaining**

- **Zod with a small own pipe**, not class-validator: one schema gives validation, the TypeScript type and the OpenAPI schema.
- **express-rate-limit inside a guard**, not `@nestjs/throttler`: only failed logins may count, and the throttler counts a request before it is handled.
- **`RepeatingJob`**, not `@nestjs/schedule`: a small base class for the five jobs (sessions, booking keys, outbox, old messages, waitlist). Rounds never overlap, a failed round is logged and tried again, and shutdown waits for the round that runs. What a job has to do is always in a table, so a restart loses nothing.
- **`PrivatePathsModule`**: Nest runs guards only on routes that exist, so this catch-all keeps answering 401 to anonymous callers on unknown paths under `/admin`, `/ai`, `/availability`, `/bookings`, `/notifications`, `/services`, `/live` and `/waitlist`.
- **Build tools**: constructor injection needs decorator metadata. `tsc` (build, `npm run dev` through the Nest CLI) and Vitest emit it; `tsx` does not, so it only runs the scripts, which use no injection.

## 3. Data model (`migrations/`)

| Table | Purpose |
| :-- | :-- |
| `users` | account, Argon2id password hash, status (active / suspended) |
| `user_roles` | roles per user (`customer`, `applicant`, `consultant`, `admin`) |
| `sessions` | SHA-256 hash of the session token, user, expiry; indexed by user and expiry |
| `consultant_applications` | customer -> consultant request with status pending / approved / rejected |
| `consultant_profiles` | a consultant's IANA time zone (empty until set), buffer and minimum notice, headline and bio |
| `listed_consultants` (view) | who may appear to customers, and with which text. Used by the catalog, the search and the public profile, so the rule exists once |
| `services` | what a consultant offers: name, duration and fee |
| `availability_rules` | weekly working hours as local minutes, overlap guarded by a trigger |
| `availability_exceptions`, `availability_exception_hours` | one date that does not follow the weekly hours; no hours means blocked |
| `bookings` | UTC start/end, confirmed or cancelled, double booking and the consultant's buffer guarded by triggers for a new and for a moved booking |
| `audit_log` | what admins did. Triggers stop `UPDATE`, `DELETE` and `INSERT OR REPLACE` |
| `favourites` | consultants a customer saved; the pair is the primary key |
| `reviews` | stars and text, one per booking: the booking id is the primary key, so two reviews cannot race |
| `outbox` | messages about bookings and waitlist offers: what to send, its fixed key, pending / delivered / dead. Delivered rows are deleted after 30 days |
| `booking_keys` | idempotency keys of bookings, for 24 hours |
| `waitlist_entries` | who waits for which day, and the time that is held for them |
| `held_slots` (view) | offers that have not run out. The one definition of a hold, used by the triggers and by the slot list |

SQLite `STRICT` tables, foreign keys on, plain `.sql` migrations applied in order and recorded in a migrations table.

## 4. Authentication

- **Passwords:** Argon2id. Never logged, never returned.
- **Sessions, not JWT:** a random token goes in an `HttpOnly` cookie; only its SHA-256 hash is stored. A database leak therefore does not give attackers usable session tokens, and sessions can be revoked instantly (suspend user, change password).
- **Session fixation:** a new session is issued on every login.
- **Password change** signs out the user's other devices.
- **Cookie flags:** `HttpOnly`, `Secure` in production (or when `SameSite=None`), `SameSite` configurable.
- **Rate limiting** on login and signup (in-memory; see limitations).

## 5. Authorization (RBAC)

- Roles map to permissions in one table (`ROLE_PERMISSIONS`). Routes declare a permission (`@RequirePermission('consultant_application:create')`) instead of checking role names, so adding a role is a data change.
- Roles can never be chosen at signup. Customers **apply**; an admin **approves**; approval inserts the role and updates the application in **one transaction**.
- Admins are seeded from the command line, never created through the API.
- Status codes: `401` not logged in, `403` wrong role or suspended.

## 5a. Notifications

```text
book / move / cancel / suspend
  -> BookingOutbox.commit: one transaction { booking change + outbox rows }      (answer the user)
  -> OutboxDispatcherJob, every second: oldest pending row of each booking -> NotiflowClient -> NotiFlow
GET /notifications -> NotificationsService -> NotiflowClient -> our own shape
```

| File in `modules/notifications/` | One job |
| :-- | :-- |
| `booking-messages.ts` | which messages a change needs, and their text (pure function) |
| `message-outbox.service.ts` | runs any change and saves its messages in one transaction |
| `booking-outbox.service.ts` | the same for bookings: picks the messages, and tells open pages |
| `outbox.repository.ts` | SQL for the `outbox` table |
| `outbox-dispatcher.job.ts` | delivers, retries, gives up |
| `outbox-prune.job.ts`, `outbox-metrics.ts` | deletes old delivered rows; counts waiting and dead ones |
| `notiflow.client.ts` | HTTP calls: 3 second limit, replies checked with Zod |
| `notifications.service.ts`, `.controller.ts` | our own API on top of it |

- **Why an outbox:** calling another service inside a booking request fails in two ways. If the call comes first, a message can be sent for a booking that is then refused. If it comes after, a crash in between loses the message. Saving both in one transaction and sending later avoids both.
- **No transaction is open during an HTTP call**, because SQLite has one writer and every booking would wait.
- **Order per booking:** only the oldest pending row of a booking is sent, so "cancel the reminders" can never overtake "plan the reminders". Different bookings do not wait for each other.
- **Retries:** no answer, `5xx`, `429` and a refused service key (`401`, `403`) are tried again after 1, 2, 4 ... 60 seconds, without a limit. Any other `4xx` marks the row `dead`, logs `outbox.dead` and goes on with the next. A reminder that could only arrive after the session started is marked dead too.
- **No duplicates:** the idempotency key is stored with the row, so a repeated request is recognised by NotiFlow. An email can still arrive twice if NotiFlow itself stops at the wrong moment (at least once delivery).
- **Following one booking:** the request ID of the booking request is saved in the row and sent as `X-Correlation-Id`, so both services log the same `correlationId`.
- **The browser never sees NotiFlow.** Its address, key, name and errors stay in this backend. It could be replaced without changing the web app.

## 5b. Live updates

```text
a change is committed -> AppEvents.publish({ name: 'slots', consultantId })
  -> LiveStreams: every open page that shows it gets `event: slots`   -> the page loads the slots again
  -> WaitlistJob: does somebody wait for that?                         -> offer + message in one transaction
```

- **Published after the commit**, so a page never loads the old state.
- **Who hears what:** events about a person go to that person's pages. A page may also watch one consultant, and hears only that their free times changed. Watching somebody who is not a listed consultant answers `404`, so the stream does not show when a customer books.
- **A stream belongs to a login session.** It is checked when the stream opens, when a session of that person ends (logout, password change, suspension), and at every heartbeat, which also finds sessions that ran out.
- **Clean-up:** a closed connection is forgotten at once, a reader that stopped reading is cut at the next heartbeat, and a shutdown sends `end` to everybody before the HTTP server closes.
- **If it does not work** (a proxy that buffers, too many tabs), the pages still have their slow polling.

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
- `GET /metrics` (Prometheus text, needs `METRICS_TOKEN`): duration by route, errors by code (`SLOT_TAKEN` counts booking conflicts), messages waiting, age of the oldest, messages given up, open live streams, memory. Labels are route patterns and codes, never an id or an address. Worth an alert: the oldest waiting message is older than five minutes, or a message was given up.

## 8. API documentation

OpenAPI 3.0.3, built by `@nestjs/swagger` from decorators next to each route. Request bodies and queries come from the same Zod schemas that validate them. Served as Swagger UI at `/docs` and JSON at `/openapi.json`. A test validates the spec and compares its routes with the expected list. Another one requests every documented JSON reply once and compares it field by field.

## 9. Testing

Unit and integration tests (Vitest + Supertest) against a real SQLite file: signup/login/logout, session behaviour, RBAC matrix, suspension revoking sessions, CORS preflight and rejection, docs, error format, races (booking, moving, waitlist), and migrations on a database with data. One test explains the SQL of the hot paths and allows no full table scan, one looks for import cycles. CI runs typecheck, lint, format check, tests and build.

## 10. Deployment

Render web service + Turso database, configured by environment variables (validated by Zod at boot; the process refuses to start on bad config). Migrations run on boot. First admin is created once with `seed:admin:prod`. Graceful shutdown on SIGTERM.

## 11. Known limitations (honest list)

- Rate limiting is in-memory: per instance, resets on restart. A multi-instance setup needs Redis.
- No email verification or password reset yet.
- No payments yet. The full list is in `PRD.md`.
- Render free tier sleeps after inactivity (cold starts). See `limitations.md`.
