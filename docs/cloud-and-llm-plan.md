# Plan: LLM and cloud work (SlotSync API)

Status: **planned, not started.** This is a weekend learning plan. Only put an item on the resume after
I have built it and can explain every step. The main plan lives in the Vistora API repo
(`docs/cloud-and-llm-plan.md`); this file covers what is specific to SlotSync.

## Prerequisite
The bookings, availability and services modules exist under `src/modules/` but are **not yet mounted**
in `src/app.ts` (only auth, consultant applications and admin are). Wire these in first (with tests),
otherwise there is nothing for an AI feature to call.

## Goal 1: LLM booking request parser (free Groq API)
Turn `tomorrow evening with a Hindi-speaking consultant` into structured filters, then use the existing
availability logic to find slots.

### Steps
1. Create a Groq key; add `LLM_API_KEY`, optional `LLM_BASE_URL`, `LLM_MODEL` to `src/config/env.ts`
   (validated with Zod, optional so the app still starts without them) and `.env.example`.
2. Write an LLM client in `src/lib/llm.ts` using Node's `fetch`, JSON mode, `temperature: 0`, 10 second timeout.
3. Prompt: return `{date, part_of_day, service_hint}`. Send today's date and the user's time zone in the prompt,
   because "tomorrow" depends on them (SlotSync already uses Luxon for time zones).
4. Validate the reply with Zod; treat it as untrusted.
5. Add `POST /api/v1/ai/parse-booking-request` (authenticated, rate limited with `express-rate-limit`).
   It returns the parsed filters only. Booking itself still goes through the normal, transaction-protected booking endpoint.
6. Add a Vitest test that mocks `fetch` so tests never call the real API.

### What I must be able to explain
- Why the AI only parses text and never creates a booking itself (the double-booking protection stays in the database).
- Why today's date and the time zone are sent in the prompt.
- How the LLM client is mocked in tests.

## Goal 2: Cloud
- SlotSync already has a `Dockerfile` and `render.yaml`. Deploy it and confirm `/health` and `/ready`, with Turso as the database.
- Optional later: generate a booking confirmation PDF and store it in S3 (same presigned-URL idea as in the Vistora plan).

## What I must be able to explain
- Docker image vs container, and what `render.yaml` automates.
- Why secrets are set in the host's dashboard and never committed.
- Why `/health` (is the process up) and `/ready` (can it reach the database) are separate.

## Resume line (use only after it works)
- Added an LLM-powered booking request parser (Groq) with Zod-validated output, time-zone-aware prompts,
  rate limiting and mocked tests; booking integrity remains enforced by database transactions.
