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
- No email verification and no password reset yet, because only messages about bookings and the waitlist are emailed. Do not treat accounts as verified.
- CSRF protection is `SameSite` cookies plus an `Origin` check on `/api` writes. There is no CSRF token.
  - With the default `COOKIE_SAMESITE=lax`, cross-site requests do not carry the cookie at all.
  - With `COOKIE_SAMESITE=none` (frontend on another site) the cookie is sent cross-site, so the `Origin` check is the only defence. In that mode a write that carries a cookie **must** also send an `Origin` header, and it must be allow-listed. Browsers always do this; scripts using a copied cookie without `Origin` are refused.
- Suspended users and password changes revoke sessions immediately. A role change takes effect on the next request because roles are read from the database on every request.

## Profiles, reviews, earnings and audit log
- Public profiles can be read without a login (name, headline, bio, services). Reading is limited to 120 requests a minute per address, and the list of all consultants needs an account.
- Reviews are published without a check, and nobody can remove one yet. An admin would need SQL.
- The search compares text with `LIKE`, which reads every active service, and it ignores upper and lower case for English letters only. Fine for thousands of services; after that, SQLite's full-text index (FTS5) is the next step.
- Nobody is told when the agenda or the meeting link changes. The message contract has no type for it, so both people see it on their bookings page.
- Earnings are the agreed fees of sessions that ended. SlotSync takes no payments, and it does not know whether a session really took place.
- The audit log is safe from the API and from ordinary SQL, not from somebody who may change the schema: they can drop the triggers. A copy outside the database would be the next step. If the server stops between an accepted email retry and its entry, that entry is missing.

## Operations
- Migrations are **forward only**: there is no rollback. To undo a change, write a new migration. Test migrations on a copy of the data (or a Turso branch) before production.
- Expired sessions are pruned at startup and then hourly by a background job inside the web process. With several instances every instance runs it, which is harmless but redundant.
- `/metrics` has the numbers of one process since its start. Nothing collects them or sends an alert yet.
- `deploy/Dockerfile` builds and starts locally (`/health` and `/ready` answer). It has not been run on a hosting provider.

## AI search
- The customer's sentence and the consultant and service names are sent to the AI provider.
- Accuracy has not been measured with a test set yet.

## Scheduling limits
- No payments or recurring bookings.
- A booking shows the present name of its service, not the one it had when it was booked.
- Slot lists are computed on request (at most 31 days). That is cheap for one consultant but is not cached.

## Live updates and waitlist
- Events live in the memory of one process. With several instances a page would miss the changes made on the others; Redis pub/sub is the fix. The waitlist would still be correct (the hold is in the database), only slower: every instance looks at the whole line every five minutes.
- At most 500 open streams per process and 4 per person. Only tried on a laptop, not behind Render's or Vercel's proxy. If a proxy cuts or buffers the stream, pages fall back to polling.
- A planned reminder that becomes due is not announced on the stream, because another service plans it.
- If the consultant blocks the day while a time is held, the offer stays visible until it runs out, but booking it answers `422 INVALID_SLOT`.
- Nobody gets a message when their waiting ends because the service or the consultant is gone. The page shows `closed`.
- Nobody gets a message when their application is approved or rejected: the message contract has no type for it. The page updates itself, and shows the reason.

## Notifications
- One server instance only. Two dispatchers would not create duplicates (the key is the same), but they could break the order within a booking.
- A `dead` outbox row is visible in the log (`outbox.dead`), in `/metrics` and in the table, not in the admin page. The admin page lists emails that NotiFlow could not deliver. With a wrong service key messages wait (`outbox.retry` with `401` in the log) and go out once the key is corrected.
- Delivered rows hold names, email addresses and message text for 30 days. Rows that were given up stay until somebody deletes them.
- Messages use the name, time zone and email from the moment of the change. A later change of a time zone does not rewrite a planned reminder.
- Changes made while the feature is off get no messages later.
- On a host that sleeps, messages wait until the next request wakes the server. Planned reminders are kept by NotiFlow, so they depend on its host instead.
- The number on the bell is at most about 30 seconds old.

## Needed before real production use
- Email verification and password reset.
- Shared rate limiting (Redis), structured log shipping, collecting the metrics, alerts.
- Automated backups and a tested restore, separate staging and production databases.
- Browser tests in CI. They exist in the web repository and run locally.
