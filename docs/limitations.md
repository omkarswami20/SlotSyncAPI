# Limitations and what production would need

Free-tier facts change. Re-check provider pages before relying on them.

## Free hosting (Render)
- The service sleeps after about 15 minutes idle, so the first request after a quiet period takes around a minute.
- One instance only. Rate limits are kept in memory per instance, so they reset on restart and would not be shared across several instances (a Redis store is the planned fix).

## Database (Turso free tier)
- Quotas apply per month. Rows scanned count as reads, so missing indexes use quota.
- Only a short point-in-time restore window. Take manual exports for anything important.
- SQLite allows one writer at a time. This is fine at this scale and is what makes the planned booking overlap trigger safe, but it is a known limit for write-heavy systems.

## Security decisions worth knowing
- Signup reveals whether an email is already registered (`EMAIL_TAKEN`). This is a deliberate usability tradeoff; login itself gives the same generic error for unknown email and wrong password.
- No email verification and no password reset yet, because there is no email provider. Do not treat accounts as verified.
- CSRF protection is `SameSite=Lax` cookies plus an `Origin` check on `/api` writes. There is no CSRF token.
- Suspended users and password changes revoke sessions immediately. A role change takes effect on the next request because roles are read from the database on every request.

## Needed before real production use
- Email verification and password reset, with a real email service.
- Shared rate limiting (Redis), structured log shipping, metrics and alerts.
- Automated backups and a tested restore, separate staging and production databases.
- OpenAPI documentation and an end-to-end browser test suite.
