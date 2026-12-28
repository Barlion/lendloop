# Production plan

The repository is not currently connected to a Vercel project. Before launch, use the existing Clerk application with its production instance, a production Convex deployment, a stable domain and a real delivery provider. Do not reuse development keys or the Cloudflare Quick Tunnel for production.

## Deploy this repository on Vercel

This project is a Next.js 16 App Router app with the project root at the repository root. The repository's `vercel.json` sets the Convex deploy-plus-Next build command, so no Vercel package is needed. Use Vercel's Git integration so pushes to the production branch deploy automatically and other branches get preview deployments.

### 1. Configure Clerk production in the existing application

Use the production instance under the existing Clerk application. Do not use the Vercel Marketplace Clerk integration for this repo: it may manage/provision a different Clerk app. In the Clerk Dashboard, create/select the production instance, enable its Convex integration, and note its Frontend API URL. Add the same session claims used in development: `aud: "convex"`, `name: "{{user.full_name}}"`, and `email: "{{user.primary_email_address}}"`.

Choose a domain you own for the production app. Clerk production does not support using only a Vercel `*.vercel.app` address. Attach the owned domain to Vercel in step 3, then add the DNS records required by both Vercel and Clerk.

### 2. Create and configure the production Convex deployment

If the existing Convex project does not have a production deployment yet, create one from a trusted local terminal at the repository root and make it the project's default production deployment:

```bash
npx convex deployment create --type prod --default
```

If the project already has a production deployment, select it and skip the create command. Set the Clerk production issuer before the first code deploy:

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN 'https://<production-clerk-frontend-api>' --prod
npx convex deploy
```

The issuer URL is public configuration, not a secret. Keep it separate from the development issuer. You can also set it through Convex Dashboard → **Settings → Environment Variables** for the production deployment.

The production deployment also needs `N8N_HMAC_SECRET` and `N8N_REQUEST_WEBHOOK_URL` if production automation is configured. Do not point production at the local Quick Tunnel. Those two variables are optional in this app's Convex config; if unset, notification actions record failures. Use a stable, publicly reachable n8n deployment before expecting production notifications/reminders.

After production exists, Convex Dashboard → **Project Settings → Deploy Keys** → generate a **Production Deploy Key**. Keep it private; add it only to Vercel's Production environment as `CONVEX_DEPLOY_KEY`.

### 3. Import the repository into Vercel

1. Push the reviewed repository to the Git provider you want to connect. In Vercel, choose **Add New → Project**, import that repository, and set the root directory to `./`.
2. Select the Next.js framework preset and npm. Set Node.js to 22 to match CI.
3. Set the Production Branch to `master` (the current repository branch) or change it to the branch you will actually use for releases.
4. Add your owned app domain in **Settings → Domains** and follow Vercel's DNS instructions. Then complete the Clerk DNS/certificate steps for its production instance.
5. Vercel reads the Build Command from `vercel.json`. Confirm **Settings → Build & Development Settings** does not override it. The command is:

   ```bash
   npx convex deploy --cmd 'npm run build' --cmd-url-env-var-name NEXT_PUBLIC_CONVEX_URL
   ```

   This deploys the functions/schema to the deployment identified by `CONVEX_DEPLOY_KEY`, sets `NEXT_PUBLIC_CONVEX_URL` for the nested Next.js build, then builds the app. Do not set Vercel's Build Command to plain `npm run build`, or Convex won't deploy on each Git deployment.

### 4. Add Vercel environment variables

In Vercel Project → **Settings → Environment Variables**, scope these to **Production**:

| Name | Value/source |
| --- | --- |
| `CONVEX_DEPLOY_KEY` | Convex production deploy key (secret) |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk production instance publishable key (`pk_live_…`) |
| `CLERK_SECRET_KEY` | Clerk production instance secret key (`sk_live_…`) |
| `APP_ORIGIN` | Exact app origin, e.g. `https://lendloop.example.com`; no path or trailing slash |

The Convex CLI sets `NEXT_PUBLIC_CONVEX_URL` during the Build Command. Do not place `CLERK_JWT_ISSUER_DOMAIN` in Vercel: it belongs in the Convex production deployment's environment. Do not put `N8N_HMAC_SECRET` or any other secret in a `NEXT_PUBLIC_` variable.

For Vercel Preview deployments, use Clerk **development** publishable/secret keys and a separate **Preview Deploy Key** named `CONVEX_DEPLOY_KEY`, scoped to Preview only. Convex creates separate preview backends per Git branch. Set the Convex project's Preview default environment variable `CLERK_JWT_ISSUER_DOMAIN` to the Clerk development Frontend API URL; without it the required Convex auth env validator will reject the preview deployment. Keep `APP_ORIGIN` unset for Preview so each temporary Vercel URL is not treated as the production Clerk origin. Preview automations can stay disabled; don't copy production n8n credentials to preview.

Save environment variables, then deploy from Vercel or push to the production branch. Changes to environment variables require a new deployment. Review Vercel build output to confirm Convex deployment and Next.js build both succeed.

### 5. Verify production

1. Visit the custom domain and verify Clerk sign-in/sign-out works with the production instance. Confirm the browser uses the production Convex URL and that the corresponding Convex deployment has the production issuer.
2. Sign in with the first admin account, then use Convex Dashboard → **Data → users** to promote only that verified row to `admin`.
3. Create a fake listing and a request with two test accounts; verify request status changes, listing availability and admin audit entries.
4. Verify the intended automation webhook and reminder flow separately. Until a stable production n8n endpoint and matching Convex secrets are configured, these event rows will transition to `failed` as designed.

Do not use `vercel env pull` from this environment for production values. If you use it locally, it writes environment values into `.env.local`; keep that file private and do not paste its contents into chat.

## Deployment sequence

1. Configure a production instance under the existing Clerk application and create a production deployment under the existing Convex project. Set the Clerk session `aud` to `convex`, plus the `name` and `email` claims. Set the production issuer before the first Convex code deploy.
2. Run `npx convex deploy` from a reviewed release commit. Configure `N8N_HMAC_SECRET` and `N8N_REQUEST_WEBHOOK_URL` in that Convex deployment if a stable production n8n host is ready. Never add them to source control or public build variables.
3. Deploy the Next.js app to Vercel using the steps above. Vercel's build command injects `NEXT_PUBLIC_CONVEX_URL`; Vercel stores the Clerk production keys and Convex deploy key in environment settings.
4. Deploy n8n on a stable HTTPS hostname behind a reverse proxy. Set `WEBHOOK_URL` to that hostname, keep the editor private behind authentication/network policy, configure persistent encrypted storage and backups, import and review the workflow exports, then publish the error workflow before the two business flows. Use Convex's n8n production webhook URL for `N8N_REQUEST_WEBHOOK_URL`.
5. Verify signed request, status-change and overdue-reminder delivery in a staging environment with fake users and listings. Verify stale/bad HMAC rejection, duplicate claim suppression, exhausted retries, and error workflow visibility before enabling real users.
6. Promote the first admin through the Convex dashboard only after verifying the target account. Seed demo data only with fake people and clearly marked test tools; never use real personal data in a demo environment.

The custom domain and account-specific dashboard values remain placeholders because this repository has no Vercel project or owned domain connected yet. The commands above were checked against the installed Convex CLI help, but no remote deployment was run here.

## AWS mapping

| Concern | Take-home implementation | Production direction on AWS |
| --- | --- | --- |
| Web app | Local Next.js dev server | Next.js container on ECS/Fargate behind ALB/CloudFront, or a managed Next.js host; use ACM TLS and a Route 53 domain |
| Identity | Clerk development instance | Clerk production instance with production domain, redirect allowlist and session claims |
| Data/backend | Convex development deployment | Convex production deployment (Convex remains the database/backend; do not mirror data into AWS) |
| Secrets | Local `.env`/`.env.local` and Convex env settings | AWS Secrets Manager for host/n8n secrets; rotate HMAC keys and grant task roles only required secret ARNs |
| Automation | Local n8n Compose and temporary tunnel | Private n8n service on ECS/Fargate behind an authenticated ingress; stable webhook URL, encrypted persistent volume/database, restricted editor and outbound allowlist |
| Delivery | Mock log nodes and Convex scheduled retries | Provider-backed delivery through a durable queue such as SQS with a dead-letter queue; idempotency key and retry policy retained end-to-end |
| Audit | Convex admin audit records for listing removals and lender trust changes | Export append-only records with actor, action, target and timestamp to CloudWatch Logs/S3 with retention and access controls |
| Monitoring | Convex records and n8n execution log | CloudWatch metrics/alarms, structured logs, delivery failure counts, DLQ depth, latency, and alerts for repeated webhook signature or retry failures |
| Recovery | Local Docker volume | Encrypted backups, tested restore procedure, defined RPO/RTO, and Convex's supported backup/export plan |

## Security changes before launch

- Review the prototype's fixed-window rate limits (5 listing creates and 10 borrow requests per user per hour) against expected user behavior, and protect the append-only admin audit log with production retention and operational access controls.
- Replace the mock sender with a provider and decide delivery semantics. The current claim-before-send design is at-most-once: a crash after claiming may skip a message. A production queue should represent claim/lease/attempt state and document how it reconciles duplicate versus lost delivery.
- Restrict n8n editing, disable broad environment access if workflow code is redesigned to use credentials, and rotate credentials after workflow/editor access changes.
- Add a Content Security Policy compatible with Clerk and the selected deployment host, plus host-level WAF/rate controls. Current Next.js config sets `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy`; CSP needs deployment-specific testing.
- Review data retention for user profile email, request history, n8n execution data, and audit records. Define deletion/export behavior and a privacy notice before real users.
- Keep test/demo accounts fake, set backup access policy, run dependency and container image scans, and rehearse incident response and secret rotation.
