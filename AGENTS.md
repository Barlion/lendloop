# AGENTS.md: LendLoop

## Goal
LendLoop is a neighbourhood tool-lending board ("Borrow what you need. Lend what you don't."). It is a hiring take-home, judged on: code structure and clarity, security-minded thinking, UX and practicality, n8n integration reliability and error handling, documentation and reasoning. Prefer simple, readable, defensible code over clever or extra code.

## Stack (fixed)
Next.js App Router, TypeScript (strict), Clerk, Convex (all data and backend logic), n8n. Do not add another database or backend. Check the docs for the installed versions before using Next.js, Clerk, Convex or n8n APIs; do not rely on memory.

## How to work
- One milestone at a time. State a short plan, implement, run typecheck, lint and tests, then stop for review.
- After each milestone, explain the key decisions in plain language so the developer can defend them.
- Small, focused commits. Ask before adding a dependency or changing the schema.
- Never claim something works unless you ran it.
- Never print, log or commit secrets. Keep `.env.example` with names only.

## Existing code
`convex/` already has `schema.ts`, `users.ts`, `listings.ts`, `lib/auth.ts`. It has not been compiled or run. Review it first. Known gap: `publicList` returns every non-removed tool, but the public page must show only available ones.

## Product requirements
Public page: name, tagline, read-only list of available tools (name and category only, no owner data), "Sign in to lend or borrow" button.

Signed-in users can: list a tool (name, category, condition, description); edit and delete their own; request a date range; approve or decline requests on their own tools; mark a loan returned. Views: all tools with availability and category filter, My listings, My requests, Incoming requests.

Roles: `user` acts only on their own listings and on requests involving their tools or borrowing. `admin` can also remove any listing, view all loans and mark a lender "Trusted Lender".

## Security rules (non-negotiable)
- Every public Convex function validates args and checks auth and ownership server-side. UI hiding is not security.
- Never accept userId, ownerId, role or status from the client when the server can derive it.
- Automation-only functions are `internalQuery`, `internalMutation` or `internalAction`.
- Return only the fields each caller needs. Never send emails or token identifiers to other users.
- The first admin is set from the Convex dashboard.

## Loan rules
- Flow: pending -> approved -> returned, or pending -> declined. Reject every other transition.
- Dates are calendar dates stored as UTC midnight; `endDate` is inclusive. Overdue means approved and `endDate` before today. Define "today" in one helper using Africa/Nairobi.
- No borrowing your own tool, no past start dates, end >= start.
- Overlap: `newStart <= end && newEnd >= start`. Check against approved loans on request AND again inside the approve mutation.
- An overdue, unreturned tool is unavailable.

## Automation (n8n)
Flow 1, request notification: a mutation writes an `automationEvents` row and schedules an internal action that POSTs to an n8n webhook. Payload: eventId, event type, recipient email, tool name, dates. Nothing else.

Flow 2, overdue reminders: n8n runs daily, GETs overdue loans from a Convex HTTP endpoint, sends one reminder per loan, then POSTs the result back.

Required for both:
- HMAC-SHA256 over `timestamp.rawBody` in both directions, constant-time comparison, reject timestamps older than 5 minutes. Verify the raw bytes, not re-serialised JSON.
- Secrets only in env vars or n8n credentials, never in exported workflow JSON.
- Idempotency: dedupe notifications by eventId; reminders by `requestId:date`. Claim the key before sending, so a retry cannot send twice. Document the trade-off (a crash after claiming may skip a send).
- Convex actions are not retried automatically: retry with backoff, cap attempts, record `failed`.
- n8n: retry on fail, plus an error workflow that makes failures visible.
- Mock notifications (logged) are acceptable.

## Extras (only after all requirements pass)
1. `convex-test` tests for every permission rule, loan transition, overlap case, bad signature, stale timestamp and duplicate write-back.
2. GitHub Actions: typecheck, lint, test.
3. Activity on each loan ("Reminder sent 2 days ago"), including failures.
4. Audit log for admin actions.
5. Rate limit on listing and request creation.
6. Security headers in Next.js.
7. Empty, loading and error states; mobile-first layout; keyboard-accessible forms.
8. Live deployment with demo data (fake people only).

## Deliverables
- App source and exported n8n workflow JSON.
- `docker-compose.yml` for n8n with a pinned version.
- README: setup, env vars, architecture diagram (Mermaid), permission table, security and data-minimisation decisions, threat model, limitations.
- PRODUCTION.md: what would change in production, including how it maps to AWS (secrets manager, audit logging, monitoring, queue with dead-letter).

## Milestones
1. Scaffold, Clerk + Convex auth, review existing code, tests set up.
2. Listings UI and public page.
3. Requests, approvals, returns, views.
4. Admin features.
5. n8n flow 1, then flow 2.
6. Extras, docs, deployment.

## Done means
A fresh clone runs by following the README alone, all checks pass, and no secret appears in the git history.

<!-- BEGIN:convex-agent-rules -->

## This is NOT the Convex you know

<!-- prettier-ignore -->
This version of Convex may differ from your training data: APIs, conventions and
recommended components may all have changed. Before writing any Convex code,
read `node_modules/convex/docs/what-to-use-when.md` first, then the relevant
guide in `node_modules/convex/docs/`. They match the installed version.

<!-- prettier-ignore -->
If your user has no Convex account, `npx convex dev` runs a backend on this
machine only. To put the app online without an account, follow
`node_modules/convex/docs/auth.md`.

`npx convex dev` adds this block back if it's removed, so commit it with your
work.

<!-- To turn this off, run npx convex ai-files disable. -->
<!-- END:convex-agent-rules -->

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
