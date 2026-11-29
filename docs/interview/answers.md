# Interview answers (say them in your own words)

Format for every answer: **short answer first**, then reason, then trade-off. Practise out loud. Never claim bookings exist; say "planned".

---

## A. About SlotSync

**Q: Tell me about your project.**
SlotSync is a consultant booking platform in two repos: a React + Redux Toolkit Query frontend and a Node/Express/TypeScript API on SQLite/Turso. I built the foundation first: signup/login with server-side sessions, role-based access (customer, consultant, admin) with an approval workflow, an admin console, Swagger docs and 33 integration tests. Booking with double-booking protection is next.

**Q: Why did you split frontend and backend into two repos?**
Independent deploys and a realistic production setup. It forced me to solve CORS, cookies across origins and env config, which a monolith hides.

**Q: What would you do differently?**
Add the booking constraint and a Redis-backed rate limiter earlier, and set up the deploy proxy from day one so I never depended on third-party cookies.

**Q: What are the limitations?**
Rate limiting is in memory (per instance), expired sessions are not purged by a job yet, no email verification or password reset, no bookings yet. I wrote these in `docs/limitations.md`.

---

## B. Auth and security

**Q: How does login work, step by step?**
1. Zod validates email and password.
2. Service loads the user by email and verifies the Argon2id hash. Same error for unknown email and wrong password, so accounts cannot be enumerated.
3. Suspended users are rejected.
4. A random 256-bit token is generated; only its SHA-256 hash is saved in `sessions` with an expiry.
5. The raw token goes in an `HttpOnly` cookie. Each login creates a new session (prevents fixation).
6. Later requests: middleware hashes the cookie, looks up an unexpired session, loads user and roles into `req.user`.

**Q: Sessions vs JWT?**
Cookie sessions for a browser app on my own API: instant revocation, HttpOnly protects against XSS theft, nothing sensitive in the client. JWT fits many services or non-browser clients, but revocation is hard. Trade-off: sessions need a database lookup per request, which is cheap here.

**Q: Why hash the session token if it is random?**
So a database leak does not hand over live sessions. High-entropy tokens do not need slow hashing, so SHA-256 is fine. Passwords are low entropy, hence Argon2id.

**Q: Why Argon2id and not bcrypt?**
Memory-hard, so GPUs and ASICs gain less; recommended by OWASP. bcrypt is still acceptable but has a 72-byte input limit and is not memory-hard.

**Q: What is CSRF and how are you protected?**
An attacker site makes the victim's browser send an authenticated request. Defences stacked: SameSite cookie, Origin header check on state-changing `/api` requests, JSON-only bodies (a cross-site form cannot send `application/json` without a preflight), and a strict CORS allow-list.

**Q: What is XSS and how does it relate to your cookie?**
Injected script running in my page. `HttpOnly` means that script cannot read the session cookie. React escapes output by default and Helmet sets a CSP. I still would not call it solved; I avoid `dangerouslySetInnerHTML`.

**Q: Explain CORS.**
Browsers block a page from reading responses from another origin unless that server opts in with `Access-Control-Allow-Origin`. For non-simple requests the browser first sends an OPTIONS preflight. With cookies, the server must return an exact origin (not `*`) plus `Access-Control-Allow-Credentials: true`, and the client must use `credentials: 'include'`. CORS protects users' browsers; it is not server-side authentication.

**Q: What are SameSite values?**
`Strict`: never sent cross-site. `Lax`: sent on top-level navigations, not on cross-site subrequests. `None`: always sent, requires `Secure`. Site means registrable domain, so `localhost:5173` and `localhost:3000` are the same site, but `x.vercel.app` and `y.onrender.com` are not.

**Q: What breaks cookies in production?**
Different sites need `SameSite=None; Secure`, and Safari, Brave and strict Firefox block such third-party cookies. Fix: proxy `/api` through the frontend host (one origin) or use subdomains of one domain.

**Q: How do you stop brute force?**
Per-IP rate limit on login and signup, Argon2 cost slows each guess, identical error messages. Limitation: in-memory limiter; production scale needs Redis and per-account throttling.

**Q: SQL injection?**
Every query is parameterised (`?` placeholders). User input is never concatenated into SQL. Zod validates shape and length first.

**Q: What does Helmet do?**
Sets security headers: CSP, X-Content-Type-Options, frame protections, referrer policy, and HSTS in production only (HSTS on plain HTTP is harmful).

**Q: Where do you store secrets?**
Environment variables, validated at boot by Zod; `.env` is git-ignored and `.env.example` documents names only. The process refuses to start with bad config.

---

## C. RBAC and business rules

**Q: How is RBAC designed?**
Roles map to permissions in one object (`ROLE_PERMISSIONS`). Routes call `requirePermission('...')` rather than checking role names. Adding a role or permission is a data change, not a hunt through routes. Users can have multiple roles.

**Q: 401 vs 403?**
401: not authenticated. 403: authenticated but not allowed (wrong role or suspended). 404 for unknown resources.

**Q: Why can't a user pick a role at signup?**
Privilege escalation. Everyone starts as a customer; the only path to consultant is application -> admin approval; admins are seeded from the CLI.

**Q: Why a transaction when approving?**
Two writes (application status, role insert) must succeed or fail together. Otherwise a crash leaves an approved application with no role. Re-approving an already reviewed application returns 409.

**Q: What happens on suspension?**
Status flips and all that user's sessions are deleted, so access ends immediately, not at cookie expiry.

---

## D. API design

**Q: How is the API structured?**
Routes (HTTP only) -> services (rules, transactions) -> repositories (the only SQL) -> db client. A factory `createApp({db, env, logger})` wires dependencies manually, so tests run the real app on a temp database.

**Q: How do you handle errors?**
Custom error classes with a code, thrown anywhere, converted by one error handler into `{ error: { code, message, requestId } }`. Unknown errors become a generic 500 and are logged with the request ID; internals are never returned.

**Q: Why a request ID?**
One user-visible ID ties the response, the log line and the support ticket together.

**Q: Why generate OpenAPI from Zod?**
One source of truth: the schema that validates is the schema that documents. A test fails if a route lacks documentation, so docs cannot drift.

**Q: Pagination?**
Admin users list uses `page` and `limit` with a validated max. Trade-off: offset pagination gets slow on huge tables; keyset pagination would be the next step.

**Q: Why SQLite/Turso?**
Zero-ops for a small project, SQLite-compatible locally and Turso for hosted. Trade-off: single writer, so a high-write system would move to Postgres. Raw SQL keeps me close to what the database does.

**Q: Migrations?**
Plain `.sql` files applied in order and recorded in a table; run on boot and via script. Never edit an applied migration; add a new one.

---

## E. Booking design (planned; present it as a design, not a feature)

**Q: How will you prevent double booking?**
Make the database enforce it: a unique constraint (or trigger for overlap ranges) on consultant + slot, inside a transaction. Two simultaneous requests race; one wins and the other hits the constraint, which the API maps to `409 Conflict`. A "check then insert" in application code has a race window and is not enough.

**Q: How would you model availability?**
Weekly recurring rules plus exceptions, store times in UTC with the consultant's timezone, and generate slots on demand. Pitfalls: DST and timezones, so I would test around DST changes.

---

## F. Frontend

**Q: Why RTK Query?**
Built-in caching, request deduplication, loading and error state, and tag invalidation. Less boilerplate and fewer bugs than `useEffect` + `fetch` + manual state.

**Q: How does invalidation work in your app?**
Queries provide tags; mutations invalidate them, so lists refetch automatically after approve, reject, suspend.

**Q: What happens on logout?**
`resetApiState` clears the whole cache so the next user never sees the previous user's data.

**Q: Are your route guards secure?**
No, they are UX. A user can bypass the frontend. The API enforces 401/403 on every route.

**Q: Why `credentials: 'include'`?**
Without it, `fetch` does not send cookies cross-origin. It must pair with the server's credentialed CORS.

**Q: React concepts you used?**
Context via Outlet for current user, controlled forms, derived state, error and loading states on each page.

**Q: How do you handle form validation?**
Client validation for fast feedback, server validation as the authority; server errors are shown to the user.

---

## G. Testing, quality, deploy

**Q: How did you test?**
Vitest + Supertest integration tests on a real temp SQLite database: auth flows, RBAC matrix, suspension, CORS, docs, error format. Frontend unit tests for validation. Plus a headless-Chrome run of the real cross-origin login flow. CI runs typecheck, lint, tests.

**Q: Why integration over mocks?**
The bugs that matter (SQL, cookies, middleware order) live at the seams; mocks would hide them.

**Q: How is it deployed?**
Designed for Render web service + Turso + Vercel: env vars in dashboards, migrations on boot, first admin through a one-off seed command, `/health` and `/ready` for probes. (Say "designed for" until you have actually deployed.)

**Q: Free-tier problems?**
Cold starts after idle, ephemeral disk (hence Turso, not a file), in-memory rate limiter resetting.

---

## H. General Node / JS / SQL (common follow-ups)

- **Event loop:** single thread runs JS; I/O is async and callbacks are queued. CPU-heavy work blocks everyone (Argon2 runs in native threads for this reason).
- **`async/await`:** syntax over promises; unhandled rejections must reach the error handler (Express 5 forwards rejected promises from handlers).
- **Middleware order matters:** request ID -> logging -> security headers -> CORS -> body parsing -> routes -> 404 -> error handler.
- **Index:** speeds lookups, costs writes and space. I indexed `sessions(user_id)` and `sessions(expires_at)` for revocation and cleanup.
- **Transaction / ACID:** all-or-nothing writes with isolation; used for approval.
- **`let/const/var`, closures, `==` vs `===`:** know the basics cold.
- **TypeScript:** types vanish at runtime, so Zod validates real input and I infer types from it.

---

## I. Behavioural

**Q: Why are you looking for a change?**
I have 1.5 years of experience delivering web and mobile features, and I want deeper backend and system-design ownership and a stronger team to learn from.

**Q: Salary expectations?**
Research the market range for your city and role first; give a range, not a single number, and say you are flexible for the right role.

**Q: You said AI helped you. How do I know you understand it?**
"I use AI like a pair programmer. Pick any file and I will walk you through why it exists and what breaks if I remove it." Then actually be able to do it.

**Q: Weakness?**
Early on I accepted generated fixes without fully understanding them. Now I trace the root cause, write a test that fails first, then fix.

**Q: Where do you see yourself in 2 years?**
Owning a backend service end to end, comfortable with databases, deployment and system design, and mentoring newer developers.
