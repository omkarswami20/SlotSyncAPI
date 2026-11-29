# Interview stories (STAR)

Use only true details. Items marked **FILL** need your real facts (numbers, names, dates). Interviewers probe specifics, and invented details collapse fast. Keep each story to about 90 seconds.

STAR = Situation, Task, Action, Result (add one line: what I learned).

---

## 1. Fixing production and UAT bugs

- **Situation:** In my job I worked on the web and mobile app delivered to a client. After release, bugs came from UAT and production. **FILL:** which product, which client type.
- **Task:** Find root causes quickly and fix them without breaking other flows.
- **Action:** I reproduced each bug, read logs and the failing code path, used AI tools to speed up diagnosis, then verified the fix myself before shipping. I fixed more than 10 defects. **FILL:** pick the one best bug: symptom, cause, fix.
- **Result:** Bugs closed and releases accepted. **FILL:** any number (time saved, tickets closed, client sign-off).
- **Learned:** AI is fast for hypotheses, but I own the verification. That is why I now write a failing test first.

*Honest framing if asked about AI:* "I used AI assistance, and I checked every fix by reproducing the bug and testing the result."

---

## 2. Delivering both the app and the web

- **Situation:** The product needed a mobile app and a web version. **FILL:** tech used in each.
- **Task:** Deliver frontend features on both without diverging behaviour.
- **Action:** **FILL:** what you built (screens, API integration, state handling) and how you kept logic consistent.
- **Result:** Both delivered. **FILL:** release date or user count if known.
- **Learned:** Shared API contracts matter, which is why SlotSync has OpenAPI docs generated from the validators.

---

## 3. Building SlotSync (initiative and learning)

- **Situation:** I was learning full stack in classes, and my first SlotSync version was incomplete and not deployable.
- **Task:** Turn it into something I could demo and defend in an interview, with real security and tests.
- **Action:** I planned milestones (`docs/learning-plan.md`), then built auth with server-side sessions, RBAC with an approval workflow, an admin console, a separate React frontend with RTK Query, Swagger docs and 33 integration tests. I split it into two repos to learn CORS and cross-origin cookies properly.
- **Result:** A working accounts and access-control foundation with CI, docs and tests; bookings are the next milestone.
- **Learned:** Security details (cookies, CORS, revocation) matter more than they look, and tests find real bugs.

---

## 4. A hard technical problem: cross-site cookies

- **Situation:** Login worked locally, but I realised it would silently fail in production when frontend and API sit on different domains.
- **Task:** Make auth reliable across browsers.
- **Action:** Researched SameSite and third-party cookie blocking (Safari, Brave, strict Firefox). Made `COOKIE_SAMESITE` configurable, documented the trade-off, and recommended a proxy (`/api` rewrite on the frontend host) so the browser sees one origin. Verified the cross-origin flow with a headless-Chrome end-to-end script.
- **Result:** A documented, tested approach instead of a surprise after launch.
- **Learned:** Test the deployment topology, not just localhost.

---

## 5. Data-consistency risk

- **Situation:** Approving a consultant application touches two tables.
- **Task:** Ensure a user is never half-promoted.
- **Action:** Wrapped both writes in one transaction, returned 409 if the application was already reviewed, and added tests.
- **Result:** Atomic approval with tests proving it.
- **Learned:** Consistency rules belong in the database layer, not only in application checks. I plan the same idea for double-booking.

---

## 6. Handling feedback or a mistake

- **Situation:** My first landing page described features that were not built yet.
- **Task:** Keep the project honest.
- **Action:** I noticed the overclaim during review, rewrote the copy ("Booking is coming soon"), and I keep my resume bullets limited to what exists.
- **Result:** Everything I say about the project is demonstrable.
- **Learned:** Credibility is worth more than a bigger claim.

---

## 7. Choosing a direction (career)

- **Situation:** I had Java/Spring Boot class background but was working in JavaScript, earning below market, and unsure which stack to invest in.
- **Task:** Choose a direction that raises my skills and pay.
- **Action:** Compared options (deepen Node/TypeScript vs. move to Go or Java) and decided to deepen the stack I already ship with, building SlotSync to prove backend depth.
- **Result:** A deployable full-stack project, a rewritten resume, and a plan to learn databases, system design and cloud next.
- **Learned:** Depth in one stack plus proof of work beats chasing languages.

---

## Questions to ask them

- How does the team review code and ship to production?
- What does a good first 90 days look like?
- What is the testing and on-call culture?
- How do engineers grow here (mentoring, scope increases)?
- Is relocation or international work possible? (ask later, once they like you)
