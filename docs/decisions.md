# Decision records

Short answers to "why like this?", with the moment when the answer changes.

## 1. Messages go through an outbox table

- **Problem:** a booking and its message live in two systems. Sending first can announce a booking that is then refused. Sending afterwards can lose the message in a crash.
- **Decision:** the message is saved in the same transaction as the change. A background job sends it and repeats it with the same idempotency key until it is accepted.
- **Price:** a message is up to a second late, and can in theory arrive twice. The table needs care: an index of waiting rows, delivered rows deleted after 30 days, numbers in `/metrics`.
- **Changes when:** many kinds of events must go to many services. Then a message broker takes the place of the job. The outbox table stays, because the two-systems problem stays.

## 2. Live updates use Server-Sent Events, not WebSocket

- **Problem:** two people look at the same day. One books, the other must see the slot go.
- **Decision:** `GET /live` is a normal HTTP response that stays open. Data flows only from the server to the browser, and everything the browser wants to say is already a normal request. So the cookie, the login guard, CORS, the logs and the rate limit work as everywhere else, and the browser reconnects by itself. A WebSocket would need its own login check, message format, heartbeat and reconnecting.
- **Events are hints, not data:** "the slots of this consultant changed". The page loads them with the usual request and its usual permission check. An event that is lost or comes twice does no harm, and nobody else's data can leak through the stream.
- **Price:** one connection per open page, and one more request after a hint. HTTP/1.1 allows six connections to a server, so at most four streams per person.
- **Changes when:** the browser has to send a lot as well (chat, shared editing). With several API instances the events also need Redis pub/sub, because they live in the memory of one process now (`src/events/app-events.ts` is the only file to change).

## 3. SQLite (libSQL) is enough, and when it is not

- **Why it is enough:** one writer at a time is what makes the guards simple. A trigger checks and writes with nothing in between, so there are no lock levels to get wrong. The load test in the README shows what one laptop does; a booking platform of this size needs a few bookings a minute.
- **Price:** every write waits for the one before it, so no transaction may stay open during a call to another service. Triggers hold rules that a reader has to look for in `migrations/`.
- **Changes when:** writes wait noticeably (watch `slotsync_http_request_duration_seconds` of `POST /bookings`), several regions write, or analytics run next to bookings. PostgreSQL would be next: the overlap triggers become an exclusion constraint on a time range (`EXCLUDE USING gist`), the rest is ordinary SQL.

## 4. A waitlist offer is a fact in the database, not a timer

- **Problem:** a free time is held for one person for 15 minutes. If a timer ends the hold, a restart leaves the time blocked for ever, or gives it away too early.
- **Decision:** the row stores when the offer ends. The view `held_slots` compares that with the clock at every use, and triggers refuse anybody else's booking while it lasts. No program has to run for a hold to end. The job only does what is pleasant: it tells the next person.
- **Price:** the rule uses the clock of the database, the service uses its own. If they differ by a second, somebody gets `409 SLOT_TAKEN` for that second.

## 5. An idempotency key is saved in the transaction of the booking

- **Problem:** the answer to a booking gets lost on a bad connection and the browser asks again. Without help the second request fails with "this slot is taken", taken by the person themselves.
- **Decision:** the browser sends one key per click. Key and booking are saved together, so there is no moment with one and not the other. A repeated key answers with the booking; with another body it is refused.
- **Refusals are not saved:** the same key may try again after `409`. Nothing happened, so nothing can happen twice.
