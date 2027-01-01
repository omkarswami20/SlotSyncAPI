# SlotSync: product requirements (API)

Last updated: 2027-01-02. This is the one place that says what SlotSync does, what is done and what is pending.
Technical detail lives in `architecture.md`, `booking-design.md` and `limitations.md`.

Status words: **Done** = built and covered by tests. **Pending** = not built.
Priority: **P1** = needed for a usable product, **P2** = makes it good, **P3** = later.

## 1. The product

SlotSync lets a customer find a consultant, see real free times and book one. A consultant publishes services, fees
and working hours in their own time zone. An admin decides who may be a consultant. The platform keeps a commission.

**Problems it solves**
- Booking by phone or chat takes many messages and leads to double bookings.
- Time zones confuse both sides.
- Customers cannot tell which consultants have been checked.

**Goals**
1. A customer can go from sign-up to a confirmed booking without contacting anyone.
2. Two people can never hold the same slot, even when they click at the same moment.
3. A consultant controls when they work and what they charge.
4. The API is complete and documented, so any frontend can be built on it.

**Not goals for now:** video calls, chat, group sessions, a mobile app, several consultants under one company.

## 2. Users and roles

| Role | How they get it | Can do |
| :-- | :-- | :-- |
| Customer | normal sign-up | browse, book, reschedule, cancel, apply to be a consultant |
| Applicant | consultant sign-up | own account and own application only |
| Consultant | an admin approves the application | services, hours, own bookings |
| Admin | seeded from the command line | users, applications, platform earnings |

A person can hold several roles. Nobody can choose the consultant or admin role at sign-up.
A consultant account without the customer role cannot book.

## 3. Main flows

1. **Book:** sign up -> browse the catalog (or type a sentence) -> choose a service -> see free slots -> book -> see it in my bookings.
2. **Become a consultant:** consultant sign-up -> wait as applicant -> admin approves -> set time zone and hours -> add services -> appear in the catalog.
3. **Change:** customer or consultant moves or cancels the session before the start -> the old slot is free again and both get a message.
4. **Moderate:** admin reviews applications, suspends or unsuspends users.

## 4. Business rules in force today

| Area | Rule |
| :-- | :-- |
| Sessions | 7 days by default; changing a password signs out other devices; suspending signs out all devices |
| Applications | one pending application per person; reviewed once |
| Services | 15 to 240 minutes in steps of 5; fee 0 to 100,000 whole rupees; at most 20 active per consultant |
| Hours | weekly rules in the consultant's time zone; rules on one day may not overlap; at most 50 rules |
| Changed days | one entry per date, from today until 365 days ahead, in the consultant's time zone: blocked, or other hours (at most 10 ranges). Saving a date again replaces it. Booked sessions stay; the ones outside the new hours are listed for the consultant until they are moved or cancelled |
| Buffer | 0 to 120 minutes in steps of 5, 0 at first. Kept free before and after every session the consultant gives, against all their sessions. Not asked from the customer's own calendar. Slots start one buffer apart. A change applies to new and moved bookings only |
| Minimum notice | 0 to 14 days, 0 at first. Applies to booking and to the new time of a move, for both people |
| Slots | generated on request, never stored; at most 31 days per request; from now to 90 days ahead; only times when both sides are free |
| Booking | the start must be a slot the server would offer; nobody can book their own service |
| Double booking | database triggers block an overlap for each person, as consultant or as customer |
| Suspending | a consultant's future bookings are cancelled with a reason; unsuspending does not restore them |
| Cancelling | only the two parties, only before the start; a cancelled booking never comes back |
| Rescheduling | only the two parties, only before the start, to a slot the server offers; same price; refused means unchanged |
| Public profile | name, headline, bio and active services, open without a login so the link can be shared. Headline and bio start as the text of the approved application. Hidden for suspended consultants and those without an active service. Never an email address |
| Audit log | approve, reject, suspend, unsuspend and email retry, with the admin, the person, the time and the request id. The entry is stored in the same transaction as the change. A retry happens in the other system, so its entry follows after it was accepted. An action that changed nothing has no entry. Nobody can change or delete entries: the API has no way, and triggers stop SQL |
| Earnings | a consultant sees fees, platform part and own part of confirmed sessions that have ended, by month and by service, for one year. Month and year follow the start of the session in the consultant's time zone. Running and future sessions are shown apart. The CSV has one line per session, and text that looks like a formula gets an apostrophe in front |
| Session details | the customer writes what they want to discuss (at most 1000 characters), the consultant sets a meeting link (https only). Only these two people see them, admins do not. Both can change until the session ends, also while it runs. No message is sent about a change |
| Calendar file | each booking as an `.ics` file, for its two people only, with UTC times and no email address. A moved or cancelled booking stays the same calendar event with a higher number. It is a download: calendars do not follow changes by themselves |
| Search | words in the service, the name or the headline (all must occur), price, duration, minimum rating; sorted by name, price or rating; at most 50 a page. Filters apply to single services, and only matching services are shown. With a minimum rating, people without reviews are left out. The rating filter uses the rounded average that is shown |
| Favourites | a customer saves consultants, privately: the consultant is not told. Saving twice changes nothing. A suspended consultant disappears from the list and comes back with the account |
| Reviews | 1 to 5 stars with optional text (at most 1000 characters), one per session, by its customer, after the end of a confirmed session. Cannot be changed or removed. Everybody can read them, with the first name of the author only. The average has one decimal |
| Messages | both people hear about a booked, moved or cancelled session, and get a reminder one hour before |
| Money | stored in paise; commission is 6% by default; price and commission are copied onto the booking |
| Privacy | commission and earnings on a booking are shown to its consultant only; other people's bookings return 404 |
| Admins | cannot suspend themselves or the last active admin |
| AI search | only fills search filters; never creates a booking |

## 5. Status at a glance

| Area | Done | Pending |
| :-- | :-- | :-- |
| Accounts | sign-up, login, logout, profile, change password | verify email, forgot password, delete account |
| Roles | 4 roles, permission table, consultant approval | rejection reason |
| Services | create, list, deactivate, fee | edit, reactivate, description, category |
| Availability | weekly hours, time zone, daylight saving, days off, days with other hours, buffer, minimum notice | how far ahead, per consultant |
| Booking | slots, book, list in pages, reschedule, cancel, race safety, calendar file, agenda and meeting link | detail, more filters, completed, no-show |
| Discovery | catalog, AI search, public profile, reviews, search with filters, favourites | skills and languages |
| Messages | booking messages in the app and by email, reminders, retry of failed ones | calendar file in the email, preferences |
| Money | fee and commission recorded | payment, refund, payouts |
| Admin | users, suspend, applications, earnings total, audit log | dashboard, booking list |
| Platform | Swagger, health checks, CI, request IDs, rate limits, NestJS | hosting, shared rate limits, metrics |

## 6. APIs that exist today

Base path `/api/v1`, except health. 56 documented endpoints.

| Method and path | Who | Purpose |
| :-- | :-- | :-- |
| `GET /health`, `GET /ready` | anyone | process is up; database answers |
| `POST /auth/register` | anyone | customer sign-up |
| `POST /auth/register-consultant` | anyone | consultant sign-up with an application |
| `POST /auth/login`, `POST /auth/logout` | anyone | start or end a session |
| `GET /auth/me`, `PATCH /auth/me` | logged in | read or rename my profile |
| `POST /auth/change-password` | logged in | change password |
| `POST /consultant-applications` | customer, applicant | apply |
| `GET /consultant-applications/mine` | customer, applicant, consultant | my applications |
| `GET /services/catalog` | customer | all consultants and their services at once; the web app uses `GET /consultants` |
| `GET /consultants` | customer | search, filters, sorting, pages |
| `GET /consultants/{id}` | anyone | public profile |
| `GET`, `PUT`, `DELETE /consultants/{id}/favourite` | customer | saved or not; the list is `GET /consultants?favourites=true` |
| `GET /consultants/{id}/reviews` | anyone | reviews, in pages |
| `GET /bookings/{id}/calendar.ics` | both people | calendar file |
| `PUT /bookings/{id}/agenda` | the customer | what they want to discuss |
| `PUT /bookings/{id}/meeting-link` | the consultant | link of the online meeting |
| `POST /bookings/{id}/review` | the customer | review a past session |
| `GET`, `PUT /consultants/me/profile` | consultant | my headline and bio |
| `GET /consultants/me/earnings?year=`, `GET /consultants/me/earnings.csv?year=` | consultant | what I earned, and as a file |
| `GET /services/mine`, `POST /services` | consultant | list or add a service |
| `DELETE /services/{id}` | consultant | deactivate a service |
| `GET /availability/mine`, `PUT /availability/mine` | consultant | read or replace weekly hours |
| `GET`, `PUT /availability/settings` | consultant | buffer and minimum notice |
| `GET`, `POST /availability/exceptions`, `DELETE /availability/exceptions/{id}` | consultant | days off and days with other hours |
| `GET /bookings/slots` | customer | free slots |
| `POST /bookings` | customer | book |
| `GET /bookings?view=&page=&limit=` | customer, consultant | my bookings, in pages |
| `POST /bookings/{id}/cancel` | the two parties | cancel |
| `GET /bookings/{id}/slots`, `POST /bookings/{id}/reschedule` | the two parties | where it can move to; move it |
| `GET /notifications`, `POST /notifications/{id}/read`, `POST /notifications/read-all` | logged in | my notifications |
| `GET /admin/notifications/failed`, `POST /admin/notifications/{id}/retry` | admin | emails that failed |
| `GET /admin/audit-log?action=&from=&to=&page=` | admin | what admins did |
| `GET /bookings/platform-earnings` | admin | totals |
| `GET /admin/users` | admin | users, in pages |
| `POST /admin/users/{id}/suspend`, `.../unsuspend` | admin | block or unblock |
| `GET /admin/consultant-applications` | admin | applications by status |
| `POST /admin/consultant-applications/{id}/approve`, `.../reject` | admin | decide |
| `POST /ai/parse-booking-request` | customer | sentence to search filters |

Every error has the same shape: `{ error: { code, message, details?, requestId } }`.
The full list of codes is in the README.

## 7. Pending work

Paths below are proposals. Each milestone is one or more small branches, each with tests and Swagger docs.

### M0. Move to NestJS (P1, first)
Same URLs, JSON, error codes, cookies, SQL and environment variables. No new features.
- [x] Every existing HTTP test passes with its checks unchanged.
- [x] The OpenAPI document lists the same 29 endpoints.
- [x] The web app works without a change (walked through in Chrome on 2026-12-31).

### M1. Booking basics (P1)
| API | Purpose |
| :-- | :-- |
| `GET /bookings/{id}` | one booking, for its two parties |
| `GET /bookings?status=&from=&to=` | more filters (view and pages are done) |
| `POST /bookings/{id}/reschedule` | done: move to another free slot |
| `POST /bookings/{id}/cancel` with an optional `reason` | say why |
| `POST /bookings/{id}/complete`, `POST /bookings/{id}/no-show` | consultant closes a past session |

- [x] Reschedule changes one row in one step: if the new slot is taken, the old booking stays as it was.
- [x] Two reschedules racing for one slot give one success and one `409`.
- [x] Price and commission do not change on a reschedule.
- [x] A cancelled or started booking cannot be rescheduled.
- [ ] Only the consultant can mark completed or no-show, and only after the end time.
- [x] `GET /bookings` without filters still works.

Technical notes:
- `bookings.status` has a `CHECK`, so new statuses need a table rebuild that keeps all indexes and triggers.

### M2. Consultant tools (P1)
| API | Purpose |
| :-- | :-- |
| `PATCH /services/{id}` | edit name, duration, fee, description; reactivate |
| `GET`, `POST /availability/exceptions`, `DELETE /availability/exceptions/{id}` | done: days off and one-time other hours |
| `GET`, `PUT /availability/settings` | done: buffer minutes, minimum notice. Pending: how far ahead people can book |
| `GET`, `PUT /consultants/me/profile` | done: headline, bio. Pending: skills, languages |

- [ ] A fee change never changes an existing booking.
- [x] A day off removes its slots at once; existing bookings stay and are returned as conflicts.
- [x] Buffer and minimum notice are applied when listing slots and again when booking.
- [x] Defaults (0 buffer, 0 notice, no limit) keep today's behaviour.

Technical note: a buffer checked only in the service can lose a race, so the database guard knows about it too (migration 010).

### M3. Discovery and reviews (P2)
| API | Purpose |
| :-- | :-- |
| `GET /consultants?q=&minPrice=&maxPrice=&minDuration=&maxDuration=&minRating=&sort=&page=` | done. Pending: `skill`, `language` |
| `GET /consultants/{id}` | done: public profile, services, rating |
| `POST /bookings/{id}/review`, `GET /consultants/{id}/reviews` | done: rate and read |

- [x] One review per completed booking, 1 to 5 stars, by its customer only.
- [x] Suspended consultants and those without active services do not appear.
- [x] No email address appears in any public reply.

### M4. Account recovery and messages (P1)
| API | Purpose |
| :-- | :-- |
| `POST /auth/verify-email`, `POST /auth/resend-verification` | confirm the address |
| `POST /auth/forgot-password`, `POST /auth/reset-password` | recover an account |
| `GET /bookings/{id}/calendar.ics` | add to a calendar |

Emails: booked, cancelled, rescheduled, reminder 1 hour before. Done, through NotiFlow.
- [ ] Links work once and expire. Only a hash of the token is stored.
- [ ] Forgot password gives the same answer whether or not the email exists.
- [ ] A reset signs out every device.
- [x] A failed email never fails a booking; it is saved and tried again.
- [ ] Each reminder is sent once, also after a restart.
- [x] Without email keys the app still starts, and emails are switched off.

Technical note: the free Render plan sleeps, so timed reminders need an outside trigger or an always-on plan.

### M5. Payments (P2, after M4)
Razorpay in test mode.

| API | Purpose |
| :-- | :-- |
| `POST /bookings/{id}/payment-order` | start a payment |
| `POST /webhooks/razorpay` | payment result |
| `GET /consultants/me/earnings` | done: earned and still to come. Pending: paid out |
| `GET /admin/payouts`, `POST /admin/payouts/{id}/mark-paid` | track payouts made by hand |

- [ ] A booking is confirmed by the verified webhook, never by the browser alone.
- [ ] The same webhook sent twice changes nothing the second time.
- [ ] An unpaid slot is held for a short time and then released.
- [ ] Free services skip payment.
- [ ] No card data ever reaches this server.

### M6. Admin (P2)
| API | Purpose |
| :-- | :-- |
| `GET /admin/stats` | users, bookings, income by period |
| `GET /admin/bookings` | all bookings with filters |
| `GET /admin/audit-log` | done: who changed what. Pending: payout actions |
| `POST /admin/consultant-applications/{id}/reject` with a `reason` | tell the applicant why |

- [x] Approve, reject, suspend and unsuspend write an audit row in the same transaction.
- [x] Nobody can edit or delete audit rows through the API or with SQL `UPDATE` or `DELETE`.
- [ ] Payout actions write an audit row too.

### M7. Run it for real (P1, can start after M0)
- [ ] API on Render and database on Turso; `/health` and `/ready` answer.
- [ ] Web app reaches the API through its own domain, so cookies work in every browser.
- [ ] Database backup taken and a restore tested.
- [ ] Shared rate limits (P3) and metrics (P3).

### Later (P3)
Recurring bookings, coupons, waiting list, Google Calendar sync, WhatsApp messages, account deletion and data export.

## 8. Data model

**Today:** `users`, `user_roles`, `sessions`, `consultant_applications`, `consultant_profiles`, `services`,
`availability_rules`, `availability_exceptions`, `availability_exception_hours`, `bookings`, `reviews`, `favourites`, `audit_log`, `outbox`, `schema_migrations`.

**Planned additions**

| Milestone | Change |
| :-- | :-- |
| M1 | `bookings`: more statuses |
| M2 | skills and languages; service description |
| M4 | `account_tokens`; `users.email_verified_at` |
| M5 | `payments`, `payouts`, `webhook_events` |
| M6 | rejection reason on applications |

Migrations only go forward. A file that has been applied is never edited.

## 9. Quality requirements

- **Security:** Argon2id passwords, hashed session tokens, HttpOnly cookies, origin check on writes, parameterised SQL, a permission on every private route.
- **Compatibility:** `/api/v1` replies may gain fields but never lose or rename them.
- **Tests:** each feature has a success test, a "wrong role" test and a "wrong input" test. Race tests wherever two people can compete.
- **Docs:** every route is in Swagger, and a test checks it.
- **Lists:** every new list has pages and a maximum size.
- **Secrets:** optional services stay off when their keys are missing; the app still starts.

## 10. Order of work

M0 NestJS -> M1 Booking basics -> M2 Consultant tools -> M3 Discovery -> M4 Messages -> M5 Payments -> M6 Admin.
M7 hosting can happen any time after M0. The web app follows each milestone.

## 11. Open decisions

| Question | Suggested answer |
| :-- | :-- |
| Is there a cancellation deadline? | None until payments; then a full refund up to 24 hours before |
| Who can reschedule? | Decided: either side |
| What happens to future bookings when a consultant is suspended? | Decided: cancelled, the customer sees why, and both get an email |
| Must an email be verified before booking? | Yes, once M4 is live |
| Which email provider? | Decide at the start of M4 |
| Does the platform keep its commission on a refund? | No |
