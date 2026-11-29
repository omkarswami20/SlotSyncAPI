# SlotSync: interview guide and resume material

Rule: say only what exists. Everything below is built and tested today. Bookings are **planned**; say so when asked.

## 30-second pitch

"SlotSync is a consultant booking platform I built as two repos: a React + Redux Toolkit Query frontend and a Node/Express/TypeScript API on SQLite/Turso. So far I've built the foundation: secure signup and login with server-side sessions, role-based access control with an approval workflow, an admin console, OpenAPI docs, and 33 integration tests. The booking engine with double-booking protection is the next milestone."

## Resume bullets (pick 3 to 4)

- Built a full-stack booking platform foundation as two repositories (React 19 + TypeScript + RTK Query; Node.js + Express 5 + TypeScript) connected via CORS and HttpOnly session cookies.
- Designed authentication with Argon2id hashing and server-side sessions (only SHA-256 token hashes stored), supporting instant revocation on suspension and password change.
- Implemented role-based access control (customer / consultant / admin) with a permission map, a transactional consultant-approval workflow, and an admin user-management console.
- Wrote 33 integration tests (Vitest, Supertest) and generated OpenAPI/Swagger docs from Zod schemas, with a test that fails when a route is undocumented.
- Added CI (typecheck, lint, tests), environment validation, structured request-ID logging and health/readiness probes.

Add real numbers only after deployment (e.g. "deployed on Render + Turso + Vercel").

## Questions you will be asked, with answers

**Why sessions instead of JWT?**
Browser app talking to my own API: a cookie session is simpler and safer. I can revoke it instantly, and the token is HttpOnly so XSS cannot steal it. JWTs are hard to revoke before expiry. JWT makes sense for many independent services or third-party API clients.

**Why store only a hash of the session token?**
If the database leaks, the attacker gets hashes, not usable cookies. The token is 256 bits of randomness, so a fast SHA-256 is enough; Argon2 is for low-entropy passwords.

**Why Argon2id?**
Memory-hard, resists GPU cracking; it is the OWASP-recommended choice.

**How do you prevent CSRF?**
SameSite cookie, an Origin check on state-changing requests, JSON-only bodies, and a CORS allow-list. No single layer is trusted alone.

**Explain CORS. Why can't you use `*` with cookies?**
CORS is the browser asking the server which origins may read responses. With `credentials: true` the browser rejects `*`, so I allow-list exact origins. Preflight (OPTIONS) is answered for non-simple requests.

**What was the hardest problem?**
Cross-site cookies in production. Frontend and API on different domains means `SameSite=None; Secure`, which Safari and Brave block. I documented the trade-off and chose a proxy (`/api` rewrite on the frontend host) so the browser sees one origin.

**How does RBAC work?**
Roles map to permissions in one table; routes require a permission, not a role name. Role changes happen only through the approval flow, in a transaction, so a user is never half-promoted.

**Why a transaction on approval?**
Approving updates the application and inserts the role. If one fails, both roll back; no state where the application says approved but the user has no role.

**How do you handle suspended users?**
Their sessions are deleted at suspension and login/requests check status, so access ends immediately.

**Why RTK Query?**
Caching, loading and error state, and tag invalidation. After login or logout I update or reset the cache so stale user data never shows. `refetchOnFocus` keeps the session state fresh.

**How do you protect routes on the frontend?**
Route guards (`RequireAuth`, `GuestOnly`, `RequireRole`). Important: these are UX only. The real enforcement is the API returning 401/403.

**How did you test it?**
Integration tests against a real SQLite file through Supertest, not mocks, plus a headless-Chrome cross-origin end-to-end run for cookie behaviour.

**How would you scale it?**
Move rate limiting to Redis, purge expired sessions with a job, run multiple stateless instances behind a load balancer, add DB indexes driven by query plans.

**What would you do next / how will you prevent double booking?**
A unique constraint (or trigger) on consultant + time slot so the database itself rejects overlaps, wrapped in a transaction; the API maps the violation to `409`. App-level checks alone have a race condition.

**What is not done?**
Bookings, availability, email verification, password reset, payments. (Saying this confidently is a strength.)

**Did you use AI?**
Yes, as a pair-programming tool. Be ready to explain every file: walk through one request (`POST /auth/login`) from route to repository to cookie. If you cannot explain a part, learn it before the interview.

## Walkthrough to practise (5 minutes)

1. Open `/docs` and log in from Swagger.
2. Show the login request: Zod validation -> service -> Argon2 verify -> new session -> hashed token stored -> cookie set.
3. Show a 403 for a customer on an admin route.
4. Show the test that proves it.
5. Show the frontend guard and explain why the API still enforces it.

## Links to fill in after deploy

- Live frontend: TODO
- API docs: TODO
- Repos: github.com/omkarswami20/slotsyncWeb, github.com/omkarswami20/SlotSyncAPI
