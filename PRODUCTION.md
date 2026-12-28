# Production plan

The repository is a local-development take-home, not a deployed production service. Before launch, use separate Clerk, Convex and n8n production instances, a stable domain and a real delivery provider. Do not reuse development keys or the Cloudflare Quick Tunnel.

## Deployment sequence

1. Create production Clerk and Convex projects and configure the Clerk Convex integration. Set the Clerk session `aud` to `convex`, plus the `name` and `email` claims. Put the Clerk issuer URL in Convex production environment variables.
2. Run `npx convex deploy` from a reviewed release commit. Configure `CLERK_JWT_ISSUER_DOMAIN`, `N8N_HMAC_SECRET`, and `N8N_REQUEST_WEBHOOK_URL` in that Convex deployment. Never add them to source control or public build variables.
3. Deploy the Next.js app to an HTTPS host. Set `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, and `NEXT_PUBLIC_CONVEX_URL` in that host's secret/environment settings. Set production Clerk redirect origins and the production Convex URL; run typecheck, lint, tests and build before release.
4. Deploy n8n on a stable HTTPS hostname behind a reverse proxy. Set `WEBHOOK_URL` to that hostname, keep the editor private behind authentication/network policy, configure persistent encrypted storage and backups, import and review the workflow exports, then publish the error workflow before the two business flows. Use Convex's n8n production webhook URL for `N8N_REQUEST_WEBHOOK_URL`.
5. Verify signed request, status-change and overdue-reminder delivery in a staging environment with fake users and listings. Verify stale/bad HMAC rejection, duplicate claim suppression, exhausted retries, and error workflow visibility before enabling real users.
6. Promote the first admin through the Convex dashboard only after verifying the target account. Seed demo data only with fake people and clearly marked test tools; never use real personal data in a demo environment.

Exact Next.js host commands depend on the selected host and domain, which are not set in this repository. A production release should use that host's official deployment instructions rather than treating the local commands as deployment.

## AWS mapping

| Concern | Take-home implementation | Production direction on AWS |
| --- | --- | --- |
| Web app | Local Next.js dev server | Next.js container on ECS/Fargate behind ALB/CloudFront, or a managed Next.js host; use ACM TLS and a Route 53 domain |
| Identity | Clerk development instance | Clerk production instance with production domain, redirect allowlist and session claims |
| Data/backend | Convex development deployment | Convex production deployment (Convex remains the database/backend; do not mirror data into AWS) |
| Secrets | Local `.env`/`.env.local` and Convex env settings | AWS Secrets Manager for host/n8n secrets; rotate HMAC keys and grant task roles only required secret ARNs |
| Automation | Local n8n Compose and temporary tunnel | Private n8n service on ECS/Fargate behind an authenticated ingress; stable webhook URL, encrypted persistent volume/database, restricted editor and outbound allowlist |
| Delivery | Mock log nodes and Convex scheduled retries | Provider-backed delivery through a durable queue such as SQS with a dead-letter queue; idempotency key and retry policy retained end-to-end |
| Audit | Admin audit work pending schema approval | Append-only audit records with actor, action, target, timestamp and request context; export to CloudWatch Logs/S3 with retention and access controls |
| Monitoring | Convex records and n8n execution log | CloudWatch metrics/alarms, structured logs, delivery failure counts, DLQ depth, latency, and alerts for repeated webhook signature or retry failures |
| Recovery | Local Docker volume | Encrypted backups, tested restore procedure, defined RPO/RTO, and Convex's supported backup/export plan |

## Security changes before launch

- Review the prototype's fixed-window rate limits (5 listing creates and 10 borrow requests per user per hour) against expected user behavior, and protect the append-only admin audit log with production retention and operational access controls.
- Replace the mock sender with a provider and decide delivery semantics. The current claim-before-send design is at-most-once: a crash after claiming may skip a message. A production queue should represent claim/lease/attempt state and document how it reconciles duplicate versus lost delivery.
- Restrict n8n editing, disable broad environment access if workflow code is redesigned to use credentials, and rotate credentials after workflow/editor access changes.
- Add a Content Security Policy compatible with Clerk and the selected deployment host, plus host-level WAF/rate controls. Current Next.js config sets `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy`; CSP needs deployment-specific testing.
- Review data retention for user profile email, request history, n8n execution data, and audit records. Define deletion/export behavior and a privacy notice before real users.
- Keep test/demo accounts fake, set backup access policy, run dependency and container image scans, and rehearse incident response and secret rotation.
