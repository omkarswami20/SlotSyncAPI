# Limitations and what production would need

Free-tier facts change. Re-check provider pages before relying on them.

## Free hosting (Render)
- The service sleeps after about 15 minutes idle, so the first request after a quiet period takes around a minute.
- One instance only. `TRUST_PROXY_HOPS` must match the real number of proxies (see the README), or visitors share one address for the signup limit. Rate limits are kept in memory per instance, so they reset on restart and would not be shared across several instances (a Redis store is the planned fix).

## Database (Turso free tier)
- Quotas apply per month. Rows scanned count as reads, so missing indexes use quota.
- Only a short point-in-time restore window. Take manual exports for anything important.
- SQLite allows one writer at a time. This is fine at this scale and is what makes the booking overlap trigger safe (see `booking-design.md`), but it is a known limit for write-heavy systems.

## Security decisions worth knowing
- Signup reveals whether an email is already registered (`EMAIL_TAKEN`). This is a deliberate usability tradeoff; login itself gives the same generic error for unknown email and wrong password.
- No email verification and no password reset yet, because there is no email provider. Do not treat accounts as verified.
- CSRF protection is `SameSite` cookies plus an `Origin` check on `/api` writes. There is no CSRF token.
  - With the default `COOKIE_SAMESITE=lax`, cross-site requests do not carry the cookie at all.
  - With `COOKIE_SAMESITE=none` (frontend on another site) the cookie is sent cross-site, so the `Origin` check is the only defence. In that mode a write that carries a cookie **must** also send an `Origin` header, and it must be allow-listed. Browsers always do this; scripts using a copied cookie without `Origin` are refused.
- Suspended users and password changes revoke sessions immediately. A role change takes effect on the next request because roles are read from the database on every request.

## Operations
- Migrations are **forward only**: there is no rollback. To undo a change, write a new migration. Test migrations on a copy of the data (or a Turso branch) before production.
- Expired sessions are pruned at startup and then hourly by a background job inside the web process. With several instances every instance runs it, which is harmless but redundant.
- No metrics endpoint yet; the request log (one line per request, with request id) is the only signal.
- `deploy/Dockerfile` builds and starts locally (`/health` and `/ready` answer). It has not been run on a hosting provider.

## AI search
- The customer's sentence and the consultant and service names are sent to the AI provider.
- Accuracy has not been measured with a test set yet.

## Scheduling limits
- When a consultant is suspended, customers see the cancellation in the app only. There is no email yet.
- No rescheduling, reminders, payments, buffers between sessions or recurring bookings.
- Slot lists are computed on request (at most 31 days). That is cheap for one consultant but is not cached.

## Needed before real production use
- Email verification and password reset, with a real email service.
- Shared rate limiting (Redis), structured log shipping, metrics and alerts.
- Automated backups and a tested restore, separate staging and production databases.
- An end-to-end browser test suite.
