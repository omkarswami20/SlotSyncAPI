# Booking design

One page on how scheduling works and why. The SQL is in `migrations/002`, `003`, `006`, `007`, `010`, `018`, `019` and `021`.

## Model

```text
consultant_profiles  1 ── 1  user      time zone (IANA, e.g. Asia/Kolkata), buffer, minimum notice
availability_rules   n ── 1  user      weekly rule: weekday + start/end minute (local wall clock)
availability_exceptions n ── 1 user    one date with its own hours, or none (blocked)
services             n ── 1  user      name + duration (15-240 min, steps of 5), can be deactivated
bookings             n ── 1  consultant, customer, service    UTC start/end, confirmed | cancelled
waitlist_entries     n ── 1  customer, service    a day, waiting | offered | booked | expired | left | closed
booking_keys         n ── 1  booking    the Idempotency-Key it was made with
```

## Time zone rules

1. **Instants are UTC milliseconds** in the database and ISO 8601 UTC strings in the API. Nothing else is stored.
2. **Weekly availability is local wall-clock time plus one IANA zone.** "Monday 09:00-13:00 Asia/Kolkata" is stored as weekday 1, minutes 540-780, zone `Asia/Kolkata`. It is turned into UTC only when slots are generated, so 09:00 stays 09:00 across daylight-saving changes.
3. **Slots are generated, never stored.** `generateSlots()` (pure, unit tested) walks each calendar date in the range, applies the exception of that date, or else that weekday's rules, and steps by the service duration plus the consultant's buffer, from each range's start. With a buffer of 0, slots are back to back.
4. **Daylight saving edge cases:** a wall time that does not exist (spring forward) is skipped; one that happens twice (fall back) uses the earlier instant.
5. **Dates in the slots query are calendar dates in the consultant's zone**, at most 31 days per request.
6. The server decides what a valid slot is. A booking request only names a start time, and it is accepted only if the server would have offered exactly that slot.

## Concurrency: how double booking is prevented

Checking "is it free?" in application code and then inserting is a race: two requests can both see it free. The guard is therefore in the database:

- `bookings_no_overlap` is a `BEFORE INSERT` trigger that aborts with `SLOT_TAKEN` if a **confirmed** booking of the same consultant overlaps `[start, end)`. Back-to-back bookings are allowed; cancelled ones free the slot.
- SQLite/libSQL runs one writer at a time, so the check and the insert cannot interleave. This is why a single-writer database is enough here (see `limitations.md` for the cost).
- `migrations/006_booking_guards.sql` compares across roles: someone giving a session cannot attend another one at that time, and the other way round. It also refuses a booking with a suspended consultant (`CONSULTANT_INACTIVE`, answered as 404).
- The service also pre-checks, to give a friendly answer. The trigger is what makes it correct.
- `409 SLOT_TAKEN` = a valid slot someone else just took. `422 INVALID_SLOT` = never a slot (off-grid, outside hours, in the past). `422 TOO_SOON` = within the consultant's minimum notice. `422 TOO_FAR_AHEAD` = more than 90 days ahead.
- **Moving a booking is an `UPDATE`, which the `INSERT` triggers do not see.** `migrations/007_reschedule_guards.sql` adds `BEFORE UPDATE OF start_at, end_at` triggers that check both people on either side of a booking. They leave out the booking itself (`id != NEW.id`), so it may move to a time that overlaps its old one. Cancel and rebook was not used: if the new slot were taken, the old one would be lost.
- **Buffer:** a buffer checked only in the service can lose a race: two bookings that do not overlap would both pass. `migrations/010_booking_rules.sql` adds `bookings_buffer` (insert) and `bookings_move_buffer` (update), which read the buffer at the moment of writing. They are separate from the overlap triggers, so those keep working for everybody without a buffer. The minimum notice needs no trigger: it compares one booking with the clock, not with another booking.
- **Calendar:** `bookings_calendar_changed` (migration 014) counts every change of time or status in `calendar_sequence`. The `.ics` file carries the booking id as `UID` and this number as `SEQUENCE`, so a calendar updates the event it has instead of adding a second one.
- `bookings_no_revive` stops a cancelled booking from being un-cancelled, which could collide with a newer booking.
- The same trick (`availability_rules_no_overlap`) stops overlapping rules; `CHECK` constraints reject nonsense times and a consultant booking themselves.

Tests: a race of two simultaneous requests ends with exactly one `201` and one `409`; a raw `INSERT` that bypasses the service is still rejected by the trigger. The same two tests exist for moving.

## Waitlist

Somebody who finds a day full can wait for it. When a time of that day becomes free, the first in line gets a message and 15 minutes to book it.

1. **The hold is in the database.** The view `held_slots` lists offers that have not run out, by the clock of the database. Triggers refuse a new or a moved booking of anybody else there (`SLOT_TAKEN`), with the consultant's buffer. The slot list leaves the time out for everybody but the holder.
2. **It ends by itself.** No job is needed for that; a test runs without one.
3. **The other direction is guarded too:** a time can only be offered if it is free and not held, and if the person is free then.
4. **Taking the offer is a normal booking.** A trigger marks the entry `booked`, whichever time of that day the person took, and that releases the hold.
5. **First come, first served** per consultant. Somebody who is busy at that time is skipped and keeps their place. Somebody who lets an offer run out leaves the line, so one person cannot block a time again and again.
6. **The job** (`waitlist.job.ts`) runs when a calendar changes, every few seconds for offers that ran out, and over the whole line at startup and every five minutes. Offer and message are saved in one transaction.
7. An offer is only made for a time that can still be booked at the end of the 15 minutes (minimum notice).

Between the moment a time becomes free and the offer there is a gap of some milliseconds in which a stranger may book it. That is allowed: the person in line has been promised nothing yet.

## The same request twice

`POST /bookings` takes an `Idempotency-Key`. See record 5 in `decisions.md`.

## Rules and decisions

| Topic | Decision |
| :-- | :-- |
| Who books | `customer` and `consultant` roles (a consultant may book others, never themselves) |
| Who cancels | the customer or the consultant of that booking, before it starts. Others get `404` |
| Who reschedules | the customer or the consultant, before it starts, to a slot of `GET /bookings/{id}/slots`. Price and commission do not change. If both move it at once, the last one wins and both moves are announced |
| Changing one day | existing bookings stay. The ones outside the new hours are found again on every read, not stored, so the list is right after a move, a cancellation, or a booking made in the same moment |
| Editing a service | a booked session keeps its length and fee and shows the new name. Somebody who still sees the old fee gets `409 PRICE_CHANGED`. An open offer of another length is made again |
| Deactivating a service | existing bookings stay and can still be moved; no new ones, and its waitlist closes |
| Suspending somebody | their future sessions, given and booked, are cancelled in the same batch, with a reason the other person sees, and both people get a message. Unsuspending does not restore them |
| Which slots are shown | only times when both the consultant and the viewer are free |
| Customer double booking | prevented by a second trigger (`migrations/003_customer_overlap.sql`), `409 CUSTOMER_BUSY` |
| Messages | booked, moved, cancelled: both people. Reminder: both, one hour before, only if that is still in the future. Times are in the zone of the reader, written out: their own, or the consultant's while theirs is not known. A cancellation says who cancelled |
| Buffer | belongs to the consultant who gives the session. A consultant who attends somebody else's session next to their own chose that, so it is allowed |
| Not built | payments, recurring bookings |

## API

`GET /services/catalog`, `GET|POST /services`, `DELETE /services/{id}`, `GET|PUT /availability/mine`,
`GET /bookings/slots`, `POST /bookings`, `GET /bookings`, `GET /bookings/{id}/slots`, `POST /bookings/{id}/reschedule`, `POST /bookings/{id}/cancel`, `GET|POST /waitlist`, `DELETE /waitlist/{id}`. See `/docs`.
