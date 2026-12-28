# LendLoop automation (Milestone 5)

The exports in `workflows/` are importable n8n workflows. They contain no credentials or secret values. n8n reads `N8N_HMAC_SECRET` and `LENDLOOP_CONVEX_SITE_URL` from its process environment. Keep workflow editing access limited because Code nodes can read those environment values.

## Flow 1: request notification

`requests.create` inserts a `request_created` event for the listing owner in the same Convex mutation, then schedules `automation.sendRequestNotification`. Approve, decline, and return mutations create an event for the borrower in that same mutation. Listing removal creates a `declined` event for every pending request it declines. The Convex action signs the exact JSON bytes with `HMAC-SHA256(timestamp + "." + rawBody)` and posts the minimal event to the n8n webhook. n8n enables Webhook **Raw Body**, verifies the timestamp and signature in constant time, then calls the signed Convex claim endpoint before logging the mock notification. A repeated `eventId` cannot be claimed twice. The response from n8n is signed too; Convex verifies it before marking the event sent.

Convex actions retry delivery with delays of 1, 2, then 4 seconds, with at most three attempts. A failed final attempt is recorded as `failed`. If n8n has already claimed the event and then crashes before logging/sending, retries see the existing claim and skip the notification. This is the intentional at-most-once trade-off: a crash after claiming can skip a send.

## Flow 2: overdue reminders

The daily 03:15 `Africa/Nairobi` Schedule Trigger signs a GET to `/automation/overdue`. Convex returns approved loans whose inclusive `endDate` is before Nairobi today. n8n verifies the signed response, signs a claim request for each `requestId:date`, claims it in Convex before logging the mock reminder, then signs and writes the result back. Repeated claims on the same date are ignored. n8n HTTP requests and the mock-send step retry up to three times; the shared Error Trigger workflow logs failed executions.

Reminder claims are kept even when the send fails. That avoids duplicate sends after a retry or crash, but a send failure after claiming can skip that reminder for the rest of that calendar day. The n8n error workflow and execution list make the failure visible.

## Fedora setup

Requirements: Docker Engine with Compose v2, Node.js/npm, OpenSSL, and `cloudflared`. Install cloudflared from Cloudflare’s RPM repository if needed:

```bash
curl -fsSL https://pkg.cloudflare.com/cloudflared.repo | sudo tee /etc/yum.repos.d/cloudflared.repo >/dev/null
sudo dnf install cloudflared
```

1. From the repository root, link and deploy the Convex functions to the existing development app:

   ```bash
   npx convex dev
   ```

   Complete the CLI prompts to link the already-created app. Keep this process running while you develop.

2. Make a local n8n environment file. Generate one value and set that exact value both here and in the Convex Dashboard in step 6. Do not put it in workflow JSON or send it in chat.

   ```bash
   umask 077
   openssl rand -hex 32
   $EDITOR .env
   ```

   Add these entries to `.env` (replace the placeholders locally):

   ```dotenv
   N8N_HMAC_SECRET=<same random value set in Convex>
   LENDLOOP_CONVEX_SITE_URL=https://<deployment>.convex.site
   N8N_WEBHOOK_BASE_URL=http://localhost:5678/
   ```

   `.env` is ignored by Git. Keep permissions private.

3. Start n8n, then start a Quick Tunnel in a second terminal:

   ```bash
   docker compose up -d
   cloudflared tunnel --url http://localhost:5678
   ```

   Copy the temporary `https://….trycloudflare.com` URL from cloudflared. In `.env`, set `N8N_WEBHOOK_BASE_URL` to that URL with a trailing slash, then restart n8n so its production webhook URLs use the public address:

   ```bash
   docker compose up -d --force-recreate n8n
   ```

4. Open `http://localhost:5678`, create the local n8n owner, and import all three files from `n8n/workflows/`. Activate **LendLoop - Automation error handler** first. In the settings for each of the other two workflows, select that error workflow and save. Activate both business workflows. Copy the **Production URL** from the request notification Webhook node; it should begin with the Quick Tunnel URL and end in `/webhook/lendloop/request-notification`.

5. In Convex Dashboard → Settings → Environment Variables, set:

   - `N8N_HMAC_SECRET`: the same random value used in n8n’s `.env`.
   - `N8N_REQUEST_WEBHOOK_URL`: the full production webhook URL copied in step 4.

   `LENDLOOP_CONVEX_SITE_URL` is only needed by n8n and belongs in its `.env`, not Convex.

6. In another terminal, run `npm run dev`, sign in, and create a request. Check the Convex `automationEvents` row and n8n Executions. A successful event reaches `sent`; the n8n Code node logs a mock notification.

7. To exercise reminders immediately instead of waiting until 03:15, open the overdue workflow and select **Execute workflow**. It only produces items for approved requests with an `endDate` before Nairobi today. For a local test, use a dev-only approved request and set its dates to the past in Convex Dashboard. The workflow logs a mock reminder and records `sent` in `reminders`.

8. To see n8n retry failure handling, set `LENDLOOP_TEST_FAIL_SENDS=true` in `.env`, run `docker compose up -d --force-recreate n8n`, and execute the overdue workflow on a loan whose daily reminder key has not already been claimed. The Code node retries three times, then the Error Trigger workflow logs the failed execution. Restore `false` afterward. The claim remains for that date by design.

To test Convex’s request-delivery retry cap, temporarily stop n8n or set an invalid request webhook URL in Convex. Create a request and inspect its event row after the backoff attempts; it ends in `failed` with the last error. Restore the URL after the test.

Quick Tunnels are temporary development tunnels. Restarting cloudflared can change the hostname; when it does, update `N8N_WEBHOOK_BASE_URL` and `N8N_REQUEST_WEBHOOK_URL` and restart n8n. Do not use a Quick Tunnel for production.
