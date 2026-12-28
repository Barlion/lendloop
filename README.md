# LendLoop

LendLoop is a neighbourhood tool-lending board: **Borrow what you need. Lend what you don't.** It uses Next.js App Router, Clerk, Convex and n8n. Convex is the only application database and backend.

## What it does

- Public visitors see available tools with only a name and category.
- Signed-in neighbours can list and manage their own tools, request inclusive date ranges, approve or decline requests on their listings, and mark approved loans returned.
- Admins can remove listings, see all requests and loans, and mark lenders trusted.
- The request automation sends a mock notification for created, approved, declined and returned events. The overdue automation sends a mock daily reminder.
- Loan rows show recent notification/reminder activity, including failed deliveries.
- Listing creation is limited to 5 per user per hour; borrow requests are limited to 10 per user per hour. Admin listing removals and lender trust changes are recorded in an admin-only audit history.

## Requirements

- Node.js 22 (Node 20.9+ is required by the installed Next.js/Clerk generation; CI uses 22).
- npm, Git, Docker Engine with Compose v2, OpenSSL and `cloudflared` for the local n8n flows.
- A Clerk application and a Convex development deployment.

## Fresh clone setup

1. Install packages and create the local Next.js environment file:

   ```bash
   npm ci
   cp .env.example .env.local
   ```

   `.env.local` is read by Next.js and ignored by Git. Use it for the four frontend/Convex settings below. Docker Compose reads `.env` in the repository root for n8n only. Do not copy the Clerk secret or n8n secret into client-prefixed variables. `.env.example` contains variable names only.

2. Configure Clerk in the existing Clerk application. In Clerk Dashboard → **Configure → Integrations → Convex**, enable the Convex integration and note the development **Frontend API URL**. In **Sessions → Customize session token**, keep the `aud` claim set to `convex` and add these standard claims:

   ```json
   {
     "name": "{{user.full_name}}",
     "email": "{{user.primary_email_address}}"
   }
   ```

   Save the session-token configuration. `name` and `email` populate the local user profile at sign-in. The application trusts the verified token subject for identity, never these profile claims for authorization. If a user has no full name, the app stores “Neighbour”; email can be absent.

3. Set these values in `.env.local` using the Clerk application and Convex development deployment you selected:

   ```dotenv
   NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
   CLERK_SECRET_KEY=
   NEXT_PUBLIC_CONVEX_URL=
   CLERK_JWT_ISSUER_DOMAIN=
   ```

   - Get Clerk keys from Clerk Dashboard → **API keys**. `CLERK_SECRET_KEY` is server-only; never put it in a `NEXT_PUBLIC_` variable.
   - `NEXT_PUBLIC_CONVEX_URL` is the Convex deployment URL shown by the Convex CLI/dashboard.
   - `CLERK_JWT_ISSUER_DOMAIN` is the Clerk Frontend API URL from the Convex integration, without a trailing slash.

4. Link the checked-out project to the already-created Convex app and deploy its functions:

   ```bash
   npx convex dev
   ```

   Follow the CLI link prompts and leave this process running during local development. In Convex Dashboard → **Settings → Environment Variables**, set `CLERK_JWT_ISSUER_DOMAIN` to the same Clerk Frontend API URL. Convex function environment variables are separate from `.env.local`.

5. Start the app in another terminal:

   ```bash
   npm run dev
   ```

   Open `http://localhost:3000`, sign in, and create a listing. The Clerk provider wraps the Convex provider. `ConvexProviderWithClerk` obtains the Clerk session token; the provider waits for the no-argument `users.store` mutation before mounting app queries. The backend resolves the account by the verified Clerk `tokenIdentifier` and always creates new accounts with role `user`.

### First admin

Sign in as the intended admin first so `users.store` creates the user row. In Convex Dashboard → **Data → users**, locate that row by its Clerk token identifier and change `role` from `user` to `admin`. Never accept a role from the browser. Admin UI actions are checked again in Convex mutations.

### Tests and checks

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

The automated suite uses Vitest and `convex-test`; it needs no deployed backend. Tests cover permissions, status transitions, overlap and duplicate requests, event recipients, signed automation, stale/bad signatures, idempotency and write-back behavior.

## n8n request and reminder flows (Fedora)

The pinned image in `docker-compose.yml` is `n8nio/n8n:3.7.6`. n8n runs locally; Convex cannot call a machine's localhost, so a Cloudflare Quick Tunnel exposes the local webhook to Convex. Quick Tunnels are temporary and intended for development.

1. Install Docker/Compose, OpenSSL, and `cloudflared` if missing. Start the linked Convex dev process as above. Create an n8n-only `.env` (not `.env.local`) with private permissions:

   ```bash
   umask 077
   openssl rand -hex 32
   $EDITOR .env
   ```

   Add these entries locally; use the generated random string as `N8N_HMAC_SECRET` and the Convex deployment's HTTP actions URL as `LENDLOOP_CONVEX_SITE_URL`:

   ```dotenv
   N8N_HMAC_SECRET=<random value>
   LENDLOOP_CONVEX_SITE_URL=https://<deployment>.convex.site
   N8N_WEBHOOK_BASE_URL=http://localhost:5678/
   LENDLOOP_TEST_FAIL_SENDS=false
   ```

   `.env` is ignored by Git. Set the same HMAC secret in Convex Dashboard → **Settings → Environment Variables** as `N8N_HMAC_SECRET`. Keep `N8N_REQUEST_WEBHOOK_URL` unset until step 4. `LENDLOOP_CONVEX_SITE_URL` belongs only in n8n's `.env`.

2. Start n8n and a tunnel in separate terminals:

   ```bash
   docker compose up -d
   cloudflared tunnel --url http://localhost:5678
   ```

   Copy the temporary `https://….trycloudflare.com` URL into `.env` as `N8N_WEBHOOK_BASE_URL`, with a trailing slash. Recreate n8n so it advertises the public URL:

   ```bash
   docker compose up -d --force-recreate n8n
   ```

3. Open `http://localhost:5678`, create the local n8n owner, then use **Workflows → Add workflow → Import from File** and import all three JSON files from `n8n/workflows/`. The exports contain no credentials or secret values.

4. Publish/activate **LendLoop - Automation error handler** first. Open each business workflow's **Settings**, select that error workflow, and save. Publish/activate **LendLoop - Request notifications** and **LendLoop - Overdue reminders**. In the request workflow's Webhook node, copy the **Production URL**. Confirm it starts with the current tunnel URL and ends with `/webhook/lendloop/request-notification`.

5. In Convex Dashboard → **Settings → Environment Variables**, set `N8N_REQUEST_WEBHOOK_URL` to that exact Production URL. Confirm Convex has `CLERK_JWT_ISSUER_DOMAIN` and the same `N8N_HMAC_SECRET` already set. Restart or redeploy the Convex dev process after changing deployment environment variables if the CLI asks.

6. In n8n, confirm both business workflows are published/active and the request Webhook is in production mode. With `npm run dev` and `npx convex dev` still running, create a tool request in the app. Check the request's `automationEvents` row and n8n **Executions**. The expected application-side state is `sent`; the Code node records a mock notification in the execution log.

7. To create an overdue test loan, use two local accounts to create a normal future request and have the listing owner approve it. In Convex Dashboard → **Data → requests**, edit only that development request row: leave `status` as `approved`, set `startDate` and `endDate` to UTC-midnight millisecond values in the past, and retain the existing owner/borrower/listing references. This Node command prints midnight two and one Nairobi calendar days ago, in the numeric form Convex stores:

   ```bash
   node -e 'const p=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Nairobi",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(x=>[x.type,x.value]));const t=Date.UTC(+p.year,+p.month-1,+p.day),d=86400000;console.log({startDate:t-2*d,endDate:t-d})'
   ```

   Do not add the request row directly, because approving through the app exercises the normal flow. Run **Execute workflow** on **LendLoop - Overdue reminders**; it should claim the `${requestId}:${YYYY-MM-DD}` key, log the mock reminder, and write `sent` into the matching `reminders` row. Remove this test row or restore its dates afterward. The normal loan UI correctly refuses new requests with past start dates.

8. To exercise the n8n failure path, set `LENDLOOP_TEST_FAIL_SENDS=true` in n8n `.env`, recreate n8n, and execute the overdue workflow for a fresh approved overdue test loan. It retries the mock send and the error workflow records the failed execution. Restore `false`. A claimed reminder is not retried again that calendar day: this is the deliberate at-most-once trade-off. To exercise Convex's request notification retry cap, stop n8n, create a request, then inspect the event row after retries; restore n8n and the configured URL afterward.

The HMAC covers `timestamp + "." + rawBody` in both directions. Convex and n8n reject invalid signatures and timestamps more than five minutes old. Notifications are claimed by event ID; reminders by request ID and day. Since the claim happens before the mock send, a process crash after claiming may skip that send. Failed writes remain visible in the per-loan activity panel and n8n execution history.

For n8n environment requirements, the exported Code nodes use `$env`; the request Webhook reads raw-body bytes with `this.helpers.getBinaryDataBuffer`; the reminder workflow uses Node's `crypto` through `NODE_FUNCTION_ALLOW_BUILTIN=crypto`. `docker-compose.yml` sets `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` because these Code nodes intentionally read the two n8n env variables. This allows workflow authors to access environment variables, so restrict n8n editor access. The workflow was not run as part of a documentation-only setup; verify it locally using the steps above.

## Architecture

```mermaid
flowchart LR
  Browser[Next.js app] -->|Clerk session JWT| Convex[Convex queries and mutations]
  Clerk[Clerk] -->|JWT issuer and claims| Convex
  Convex -->|signed minimal event POST| Tunnel[Cloudflare Quick Tunnel]
  Tunnel --> N8N[n8n request webhook]
  N8N -->|signed claim and result| Convex
  N8N -->|daily signed overdue GET| Convex
  Convex -->|loan state and activity| Browser
```

## Permission summary

| Action | Signed-out | User | Admin |
| --- | --- | --- | --- |
| View public available tools | Yes (name/category only) | Yes | Yes |
| Browse tools and availability | Yes | Yes | Yes |
| Create/edit/remove a listing | No | Own listing only | Own listing; remove any listing |
| Create a borrow request | No | Another user's available tool | Same as user |
| Approve/decline a request | No | Owner of that listing | Same as user |
| Mark an approved loan returned | No | Owner of that listing | Same as user |
| View all requests/loans; trust lender | No | No | Yes |
| Set own role | No | No | No; role is dashboard-managed |

## Security, privacy and threat model

- Every public Convex function has argument/return validators. Authenticated IDs come from `ctx.auth`; owner, borrower and role fields are never accepted from clients.
- A valid Clerk JWT proves identity, not authority. Convex checks owner/admin rules on every read and write that needs them. Only the dashboard promotes an admin.
- Public tool results contain only tool name/category and availability. User-facing request results contain names only when needed; they omit email, Clerk token identifiers and database ownership IDs. Automation sends only event ID/type, recipient email, tool name and dates.
- Signed automation verifies exact raw bytes with HMAC-SHA256, a five-minute timestamp limit and constant-time digest comparison. A separate event/reminder claim makes repeat deliveries idempotent.
- Threats include forged client IDs/roles/dates, cross-user listing or request writes, forged/replayed automation calls, tunnel URL changes, exposed n8n workflow editing, and delivery failures. Server-side authz, validation, HMAC, claims, retries, minimal payloads, protected env files and the error workflow address these risks.
- The mock notification/reminder nodes log instead of sending email. There is no email provider, production tunnel, production user dataset or live deployment in this take-home.

## Known limitations

- Listing views are bounded to the first 100 rows; admin loan history is paginated. The prototype does not yet have production scale/search or durable queue guarantees.
- A successful claim followed by a crash before the mock send can skip that delivery. This is documented at-most-once behavior to prevent duplicate messages.
- Rate limits use a fixed one-hour window and transactionally update one counter per user and operation. The audit log records the admin actor, action, listing and timestamp; it does not retain raw request data or external diagnostics.
- The admin audit log is append-only through the public API, but dashboard operators can still edit Convex data directly. Production needs stricter operational access and retention controls.
- A Cloudflare Quick Tunnel hostname changes when the tunnel restarts. Update both n8n `N8N_WEBHOOK_BASE_URL` and Convex `N8N_REQUEST_WEBHOOK_URL`; do not use this tunnel in production.

## Deployment outline

See [PRODUCTION.md](./PRODUCTION.md) for the Vercel deploy runbook, production architecture and AWS mapping. No Vercel project or production environment is connected/configured by this repository yet.
