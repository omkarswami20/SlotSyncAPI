# SlotsyncApi

The backend of SlotSync, a consultant booking platform: a JSON REST API (Node.js, NestJS 12, TypeScript, libSQL/SQLite).
The web app lives in its own repository, **SlotsyncWeb** (React, Redux Toolkit Query), and calls this API across origins using CORS and cookies.

**What it does:** customers sign up, browse consultants and book a free time slot; consultants publish services and weekly working hours in their own time zone; admins approve who becomes a consultant. The interesting parts are the **time zone aware slot generation** and a **double-booking guard enforced by the database**, not just by application code.

```text
Customer ──► browse catalog ──► list free slots ──► book ──► move or cancel (frees the slot)
Consultant ─► apply ─► admin approves ─► set time zone + weekly hours + services
```

## What works today

- **Sign up, log in, log out, profile, change password** with Argon2id password hashing.
- **Server-side sessions** in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` in production). Only a SHA-256 hash of the session token is stored in the database. A new session is issued on every login, and changing a password signs out other devices.
- **Role-based access control (RBAC)** with roles `customer`, `consultant` and `admin`:
  - everyone starts as a `customer`; roles can never be chosen at signup,
  - customers apply to become consultants, and an admin approves or rejects (approval grants the role atomically in one transaction),
  - admins list users and suspend or unsuspend them (suspending revokes all of that user's sessions at once),
  - admin accounts are seeded from the command line, never created through the API.
- **Safe error handling**: one JSON error format with a request ID, Zod validation on every input, no internals leaked on 500s.
- **Security basics**: Helmet headers, CSP, Origin check on state-changing requests, rate limiting on login and signup, body size limit, parameterised SQL only.
- **Health and readiness**: `GET /health` and `GET /ready` (checks the database).
- **CORS for a separate frontend**: only origins listed in `CORS_ORIGINS` may call the API, with credentials (cookies) enabled; preflights are answered and everything else gets no CORS headers.
- **Swagger / OpenAPI docs**: interactive Swagger UI at `/docs` and the raw OpenAPI 3 document at `/openapi.json`. The document is built from decorators next to each route, request schemas come from the same Zod validators the API enforces, and a test validates the spec and compares its list of routes. Log in through `/auth/login` in the UI, then use _Try it out_ on protected endpoints (the session cookie is sent automatically). Set `DOCS_ENABLED=false` to hide the docs.
- **Bookings**: consultants set a weekly schedule, days off and a time zone and create services; customers list free slots and book; either side can reschedule or cancel. Slots are generated on request, instants are UTC, and a database trigger makes double booking impossible (two simultaneous requests for one slot give one `201` and one `409`). See `docs/booking-design.md`.
- **Notifications**: both people get a message (in the app and by email) when a session is booked, moved or cancelled, and a reminder one hour before. Messages are saved in the same transaction as the booking and delivered in the background by a separate service, NotiFlow, so booking works while it is down. See `docs/architecture.md`, section 5a.
- **Feature modules**: one Nest module per feature. Layering (controller -> service -> repository) is enforced by lint rules, and modules export only their service.
- **Secure by default**: a global guard asks for a login on every route that is not marked `@Public()`.
- **Waitlist**: wait for a full day; a time that becomes free is held for the first in line for 15 minutes, by the database.
- **Live updates** over Server-Sent Events: an open page hears when something it shows has changed.
- **Repeating a booking is safe**: with an `Idempotency-Key` the same click books once.
- **Monitoring**: `GET /metrics` in the Prometheus format, behind a token.
- **Background housekeeping**: expired sessions, used booking keys and delivered messages are deleted hourly.
- **Automated tests** (Vitest + Supertest): unit tests for the time zone and slot logic, the module wiring and the session prune job, plus integration tests for auth, RBAC, CORS, docs and the whole booking flow including the race.
- **Readable logs**: one line per request in development (`POST /api/v1/auth/login 401 96ms`), JSON lines with `service`, `event` and `correlationId` elsewhere (or with `LOG_FORMAT=json`), and the startup log prints the docs, health and CORS settings (never secrets).

## Design decisions

- **Server-side sessions, not JWT.** One browser app talking to its own API: a cookie session can be revoked instantly (suspension, password change) and an `HttpOnly` cookie cannot be read by XSS.
- **Argon2id for passwords.** It is memory-hard, so GPU cracking of a leaked database is expensive; it is the OWASP-recommended default.
- **SHA-256 (not Argon2) for session tokens.** Tokens are 256 bits of randomness, so a fast hash is enough. If the database leaks, the attacker gets hashes, not usable cookies.
- **Approval in one transaction.** Marking the application approved and granting the role either both happen or neither does.
- **CSRF defence in layers.** `SameSite` cookie, `Origin` check on writes, JSON-only bodies and a CORS allow-list.

More detail in `docs/architecture.md`, `docs/booking-design.md`, `docs/decisions.md` and `docs/limitations.md`.

## AI search

`POST /api/v1/ai/parse-booking-request` turns "mock interview tomorrow evening" into a date, a part of the day and a service. The model only reads the sentence: its reply is validated, and booking still goes through the normal endpoint. Set `LLM_API_KEY` and `LLM_MODEL` to turn it on.

## Two kinds of sign-up

| Sign-up    | Endpoint                                | Role                                                   | Can                                                     |
| ---------- | --------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------- |
| Customer   | `POST /api/v1/auth/register`            | `customer`                                             | book consultants                                        |
| Consultant | `POST /api/v1/auth/register-consultant` | `applicant`, then `consultant` after an admin approves | offer services and hours, see and cancel their bookings |

A consultant account cannot book. A customer can still apply to become a consultant and keeps both roles.

## Notifications

Set `NOTIFICATIONS_URL` and `NOTIFICATIONS_API_KEY` to the address and key of NotiFlow. Without them the app starts, bookings work and no messages are saved. Only this backend talks to NotiFlow: its name and its errors never appear in a reply or in the OpenAPI document (a test checks the document).

To try it without NotiFlow, run `node tests/fake-service/start.ts 4195` and use `http://127.0.0.1:4195` with the key `fake-service-key`. (Do not use port 4190: `fetch` refuses it.)

## Load test

`npm run build`, start the server on an empty local database, then `node tests/load/booking-load.ts` with `ADMIN_EMAIL` and `ADMIN_PASSWORD` set. Measured on 2027-01-02, client and server on the same laptop (Intel i5-10300H, 8 GB RAM with 2.4 GB free, Windows 11, Node 24, local SQLite file), 10 requests at a time. "Before" is the version without live updates, waitlist and booking keys; both were run twice, in turns:

| Requests                                           | Before, per second | Now, per second | Now, p50 | Now, p95 |
| :------------------------------------------------- | -----------------: | --------------: | -------: | -------: |
| 2000 x list 7 days of slots, empty calendar        |           147, 186 |        192, 195 |    49 ms |    63 ms |
| 1000 x book different slots (with 4 messages each) |             72, 73 |          72, 71 |   138 ms |   154 ms |
| 50 x book the same slot: one `201`, 49 `409`       |           208, 203 |        149, 192 |    47 ms |    59 ms |
| 2000 x list 7 days of slots, full calendar         |           145, 145 |        156, 152 |    63 ms |    86 ms |

With 200 live streams open that all watch this consultant, booking runs at about 55 per second, and every stream gets every event.

These numbers say nothing about a hosted server or about Turso.

## Fees and commission

A consultant sets a fee in rupees per service. Each booking stores the fee and the platform's share (`PLATFORM_COMMISSION_PERCENT`, 6 by default) in paise. No money moves: there is no payment provider yet.

## Not built yet

Payments, email verification, password reset, recurring bookings, Redis-backed rate limiting. See `docs/PRD.md` for the full list and order, and `docs/limitations.md`.

## Quick start

Requires Node.js 22 or newer.

```bash
npm install
cp .env.example .env        # defaults to a local SQLite file, no account needed
# set ADMIN_EMAIL and ADMIN_PASSWORD in .env, then:
npm run seed:admin          # creates the first admin (also applies migrations)
npm run dev                 # http://localhost:3000, API docs at http://localhost:3000/docs
```

Then start **SlotsyncWeb** (`npm run dev` there, http://localhost:5173). The default `CORS_ORIGINS=http://localhost:5173` already allows it.

## Scripts

| Script                               | What it does                                                      |
| :----------------------------------- | :---------------------------------------------------------------- |
| `npm run dev`                        | Start with file watching (Nest CLI, compiles to `dist/`)          |
| `npm test`                           | Run all tests (uses a throwaway local SQLite file)                |
| `npm run typecheck` / `npm run lint` | Static checks (lint also enforces the module layering rules)      |
| `npm run format`                     | Format with Prettier                                              |
| `npm run build` / `npm start`        | Compile to `dist/` and run it                                     |
| `npm run migrate`                    | Apply pending SQL migrations in `migrations/`                     |
| `npm run seed:admin`                 | Create or promote the admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD` |

## API (`/api/v1`)

Interactive docs with request examples: `/docs` (Swagger UI) and `/openapi.json`.

| Method             | Path                                                                                          | Who                  |
| :----------------- | :-------------------------------------------------------------------------------------------- | :------------------- |
| POST               | `/auth/register`, `/auth/login`                                                               | anyone               |
| POST               | `/auth/logout`                                                                                | anyone               |
| GET / PATCH        | `/auth/me`                                                                                    | logged in            |
| POST               | `/auth/change-password`                                                                       | logged in            |
| POST               | `/consultant-applications`                                                                    | customer             |
| GET                | `/consultant-applications/mine`                                                               | customer, consultant |
| GET                | `/consultants?q=&minPrice=&maxPrice=&minDuration=&maxDuration=&minRating=&sort=&page=&limit=` | customer, consultant |
| GET                | `/consultants/:id` (public profile)                                                           | anyone               |
| GET / PUT / DELETE | `/consultants/:id/favourite` (list: `/consultants?favourites=true`)                           | customer, consultant |
| GET                | `/consultants/:id/reviews?page=&limit=`                                                       | anyone               |
| GET                | `/bookings/:id/calendar.ics`                                                                  | its two people       |
| PUT                | `/bookings/:id/agenda`                                                                        | its customer         |
| PUT                | `/bookings/:id/meeting-link` (https only)                                                     | its consultant       |
| POST               | `/bookings/:id/review` (once, after the session)                                              | its customer         |
| GET / PUT          | `/consultants/me/profile` (headline, bio)                                                     | consultant           |
| GET                | `/consultants/me/earnings?year=` and `/consultants/me/earnings.csv?year=`                     | consultant           |
| GET                | `/services/catalog`                                                                           | customer, consultant |
| GET / POST         | `/services/mine`, `/services`                                                                 | consultant           |
| PATCH              | `/services/:id` (name, length, fee)                                                           | consultant           |
| DELETE             | `/services/:id` (deactivate)                                                                  | consultant           |
| GET / PUT          | `/availability/mine`                                                                          | consultant           |
| GET / PUT          | `/availability/settings` (buffer, minimum notice)                                             | consultant           |
| GET / POST         | `/availability/exceptions` (days off, other hours)                                            | consultant           |
| DELETE             | `/availability/exceptions/:id`                                                                | consultant           |
| GET                | `/bookings/slots?consultantId=&serviceId=&from=&to=`                                          | customer, consultant |
| POST               | `/bookings`                                                                                   | customer, consultant |
| GET                | `/bookings?view=&page=&limit=` (mine, either side)                                            | customer, consultant |
| POST               | `/bookings/:id/cancel`                                                                        | the two parties      |
| GET                | `/bookings/:id/slots?from=&to=` (where it can move to)                                        | the two parties      |
| POST               | `/bookings/:id/reschedule`                                                                    | the two parties      |
| GET / POST         | `/waitlist` (wait for a full day)                                                             | customer, consultant |
| DELETE             | `/waitlist/:id`                                                                               | customer, consultant |
| GET                | `/live?consultantId=` (Server-Sent Events)                                                    | logged in            |
| GET                | `/ai/status`                                                                                  | customer, consultant |
| GET / PUT          | `/notifications/preferences` (reminder emails)                                                | logged in (own)      |
| GET                | `/admin/notifications/stats?from=&to=`                                                        | admin                |
| GET                | `/notifications?page=&limit=`                                                                 | logged in (own)      |
| POST               | `/notifications/:id/read`, `/notifications/read-all`                                          | logged in (own)      |
| GET                | `/admin/audit-log?action=&from=&to=&page=&limit=`                                             | admin                |
| GET                | `/admin/notifications/failed?page=&limit=`                                                    | admin                |
| POST               | `/admin/notifications/:id/retry`                                                              | admin                |
| GET                | `/admin/users?page=&limit=`                                                                   | admin                |
| POST               | `/admin/users/:id/suspend`, `/unsuspend`                                                      | admin                |
| GET                | `/admin/consultant-applications?status=`                                                      | admin                |
| POST               | `/admin/consultant-applications/:id/approve`, `/reject`                                       | admin                |

| Status | Codes                                                                                                                                                                                                                                                                                                                                                                                 | Meaning                                                                                                  |
| :----- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------- |
| `400`  | `VALIDATION_ERROR` (with `details`), `INVALID_JSON`, `BAD_REQUEST`, `WRONG_PASSWORD`                                                                                                                                                                                                                                                                                                  | the request is wrong                                                                                     |
| `401`  | `UNAUTHENTICATED`, `INVALID_CREDENTIALS`                                                                                                                                                                                                                                                                                                                                              | not logged in, session ended, or wrong email or password                                                 |
| `403`  | `FORBIDDEN`, `ACCOUNT_SUSPENDED`                                                                                                                                                                                                                                                                                                                                                      | logged in but not allowed                                                                                |
| `404`  | `NOT_FOUND`                                                                                                                                                                                                                                                                                                                                                                           | unknown, or not yours                                                                                    |
| `409`  | `ACCOUNT_CHANGED`, `EMAIL_TAKEN`, `APPLICATION_PENDING`, `ALREADY_REVIEWED`, `TOO_MANY_SERVICES`, `RULE_OVERLAP`, `SCHEDULE_NOT_SET`, `SLOT_TAKEN`, `CUSTOMER_BUSY`, `CANNOT_BOOK_SELF`, `ALREADY_CANCELLED`, `CANNOT_SUSPEND_SELF`, `LAST_ADMIN`, `NOT_FAILED`, `NOT_COMPLETED`, `PRICE_CHANGED`, `IDEMPOTENCY_CONFLICT`, `SLOTS_AVAILABLE`, `ALREADY_WAITING`, `TOO_MANY_WAITLISTS` | valid, but conflicts with the current state                                                              |
| `413`  | `PAYLOAD_TOO_LARGE`                                                                                                                                                                                                                                                                                                                                                                   | body over 100 kB                                                                                         |
| `415`  | `UNSUPPORTED_MEDIA_TYPE`                                                                                                                                                                                                                                                                                                                                                              | the body is not JSON                                                                                     |
| `422`  | `INVALID_SLOT`, `TOO_SOON`, `TOO_FAR_AHEAD`, `DAY_NOT_BOOKABLE`                                                                                                                                                                                                                                                                                                                       | not a slot the server offers, within the minimum notice, more than 90 days ahead, or a day without hours |
| `429`  | `RATE_LIMITED`                                                                                                                                                                                                                                                                                                                                                                        | wait for the seconds in `Retry-After`                                                                    |
| `500`  | `INTERNAL_ERROR`                                                                                                                                                                                                                                                                                                                                                                      | a bug: the log line has the same `requestId`                                                             |
| `502`  | `AI_UNAVAILABLE`                                                                                                                                                                                                                                                                                                                                                                      | the AI provider failed                                                                                   |
| `503`  | `SERVICE_UNAVAILABLE`, `NOTIFICATIONS_UNAVAILABLE`, `AI_NOT_CONFIGURED`                                                                                                                                                                                                                                                                                                               | the database is busy or unreachable (try again), or that one feature is off or away                      |

The list lives in `src/common/errors.ts`; a code always has the same status.

### How a booking works

```text
1. consultant  PUT  /availability/mine   { "timezone": "Asia/Kolkata",
                                           "rules": [{ "weekday": 1, "start": "09:00", "end": "13:00" }] }
2. consultant  POST /services            { "name": "Career call", "durationMinutes": 60 }
3. customer    GET  /services/catalog                          -> consultants and their services
4. customer    GET  /bookings/slots?consultantId=..&serviceId=..&from=2026-12-21&to=2026-12-27
                                                               -> [{ "startAt": "2026-12-21T03:30:00.000Z", ... }]
5. customer    POST /bookings          { "serviceId": "..", "startAt": "2026-12-21T03:30:00.000Z" }
6. either side POST /bookings/:id/reschedule { "startAt": ".." } -> moved, or refused and unchanged
7. either side POST /bookings/:id/cancel                       -> the slot is free again
```

All times in requests and responses are ISO 8601 **UTC**. The `from` / `to` dates are calendar dates in the consultant's time zone (at most 31 days). Weekdays are `0` (Sunday) to `6`. If two people book the same slot at the same moment, exactly one gets `201` and the other `409 SLOT_TAKEN`. The reasoning is in `docs/booking-design.md`.

Errors always look like:

```json
{
  "error": {
    "code": "EMAIL_TAKEN",
    "message": "An account with this email already exists.",
    "requestId": "..."
  }
}
```

## Frontend and cookies: read this before deploying

The session is an `HttpOnly` cookie. Whether the browser sends it depends on whether the frontend and API are the **same site**:

| Setup                                                                                                         | Settings                                                    | Notes                                                                                                                                                          |
| :------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local: `localhost:5173` to `localhost:3000`                                                                   | `COOKIE_SAMESITE=lax`                                       | Same site (ports are ignored), works out of the box                                                                                                            |
| **Recommended in production**: the frontend host proxies `/api/*` to this API (see SlotsyncWeb `vercel.json`) | `COOKIE_SAMESITE=lax`, frontend leaves `VITE_API_URL` empty | Browser sees one origin: no third-party-cookie problems                                                                                                        |
| Direct cross-site calls (e.g. `x.vercel.app` to `y.onrender.com`)                                             | `COOKIE_SAMESITE=none`, `CORS_ORIGINS=<frontend origin>`    | Needs HTTPS. Safari, Brave and strict-mode Firefox block third-party cookies, so login can silently fail for those users. A custom shared domain also fixes it |

## Deploying (free tier)

1. **Database**: create a free [Turso](https://turso.tech) database. Note its `libsql://...` URL and create a read-write auth token.
2. **Host**: create a Render _Web Service_ from this repo (the `render.yaml` blueprint does it for you).
3. Set `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` and `CORS_ORIGINS` (your frontend URL) in the Render dashboard. `NODE_ENV=production` is already set.
4. On first boot the server applies migrations automatically. Create the first admin once from a shell with `ADMIN_EMAIL` and `ADMIN_PASSWORD` set: `npm run build && npm run seed:admin:prod`.
5. Deploy **SlotsyncWeb** and point it at this API (see that repository's README).
6. **Check the visitor's address.** Open the deployed web app, then find that request in the Render log. `req.ip` must be your own public IP address. If it is another address, a proxy is being counted as the visitor and everybody shares one signup limit: raise `TRUST_PROXY_HOPS` by one and check again. Do not set it higher than needed, because then a visitor can fake their address.

A Dockerfile is included as an alternative: `docker build -f deploy/Dockerfile .` See `docs/limitations.md` for free-tier caveats.

## Project layout

```text
src/
  server.ts              process entrypoint: start, log, shut down
  app.module.ts          root module: feature modules, global guards and exception filter
  app.setup.ts           what runs before the routes: request ID, logs, docs, Helmet, CORS, JSON, Origin check
  common/                errors, time zone helpers, permission table, decorators, guards, filter, Zod pipe
  config/ db/ logging/   env validation, libSQL client and migrations, pino; each with its Nest module
  modules/<name>/        <name>.module, .controller, .service, .repository, .schemas
                         users, auth, consultants, directory, reviews, earnings, audit, services, availability, bookings, waitlist, live, notifications, admin, ai, health
  events/ metrics/       what changed (in memory), numbers for monitoring
  openapi/               documentation decorators, response schemas, Swagger UI
  scripts/               migrate, seed:admin
migrations/              plain .sql files, applied in order and recorded
tests/unit/              time zones, slot generation, rate limits, module wiring
tests/integration/       API tests
tests/fake-service/      a stand-in for the notification service, also used by the web app's browser tests
tests/load/              a small load test for a local server
docs/                    PRD, architecture, booking design, decisions, limitations
```

## Adding a feature module

1. Create `src/modules/<name>/` with `<name>.controller.ts`, `<name>.service.ts`, `<name>.repository.ts` and `<name>.schemas.ts` as needed, and a module that exports only the service:

   ```ts
   @Module({
     imports: [UsersModule], // modules whose service you need
     controllers: [ThingsController],
     providers: [ThingsService, ThingsRepository],
     exports: [ThingsService],
   })
   export class ThingsModule {}
   ```

2. Add it to `features` in `src/app.module.ts`, before `PrivatePathsModule`. That also puts it under `/api/v1`.
3. Give every route `@RequirePermission(...)` (or `@Public()`), validate input with `ZodValidationPipe`, and describe it with `@ApiOperation`, `@ApiZodBody` and `@ApiJson`. A new permission goes into `src/common/permissions.ts`.
4. Keep to the layering: controllers call services, services call repositories, and other modules are used only through their service. Lint fails the build if you break this.
5. Add a migration in `migrations/`, the route to the list in `tests/integration/docs.test.ts`, and tests.

## License

UNLICENSED (All rights reserved).
