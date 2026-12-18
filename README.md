# LendLoop

A small neighborhood tool-lending app. Built as a take-home: **Next.js (App Router) + Clerk + Convex + n8n + TypeScript**.

> Status: code written and the Convex backend type-checks. It has **not** been run against live Clerk/Convex/n8n instances, because those need accounts and keys that must be created by a person. Follow the setup below to run it.

## What it does

- **Public page**: read-only list of tools (name + category only, served by a query that returns nothing else), plus "Sign in to lend or borrow" (Clerk).
- **Signed-in users**: list/edit/delete their own tools, request to borrow for a date range, approve/decline requests on their own tools, mark a loan returned.
- **Views**: All tools (availability + category filter), My listings, My requests, Incoming requests.
- **Admin**: remove any listing, view all loans, mark a lender as Trusted Lender.
- **n8n**: (1) notification workflow triggered by Convex when a request is created or changes status; (2) daily overdue-reminder workflow that reads overdue loans from a Convex HTTP endpoint and writes the reminder status back.

## Architecture

```
Browser ── Clerk (JWT "convex") ──> Convex (queries/mutations; ALL access control lives here)
Convex mutation ──schedules──> notify.sendLoanEvent (action) ──signed POST──> n8n webhook ──> notification channel
n8n (daily 09:00) ──signed GET /automation/overdue──> Convex http.ts ──> overdue loans (minimal fields)
n8n ──signed POST /automation/reminder-status (idempotent)──> Convex http.ts ──> automationEvents
```

Files: `convex/schema.ts`, `tools.ts`, `loans.ts`, `users.ts` (domain logic + authorization), `notify.ts` (outbound webhook), `http.ts` (inbound endpoints), `sign.ts` (HMAC), `lib.ts` (auth helpers). n8n exports are in `n8n/`.

## Local setup

1. `npm install`
2. **Clerk**: create an application, then in *JWT Templates* create a template named **`convex`** (use the Convex preset). Copy the publishable key, secret key and the issuer domain.
3. **Convex**: `npx convex dev` (log in and create a project; this also generates `convex/_generated`).
4. Create `.env.local` from `.env.example` (`NEXT_PUBLIC_CONVEX_URL`, Clerk keys, `CLERK_JWT_ISSUER_DOMAIN`).
5. Set Convex environment variables (stored in Convex, not in code):
   ```
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<name>.clerk.accounts.dev
   npx convex env set AUTOMATION_SHARED_SECRET "$(openssl rand -hex 32)"
   npx convex env set N8N_WEBHOOK_URL http://localhost:5678/webhook/lendloop-loan-events
   npx convex env set ADMIN_CLERK_IDS user_xxx      # your Clerk user id(s)
   ```
   Convex actions run in the cloud, so for a local n8n expose it with a tunnel (e.g. `ngrok http 5678`) and use that URL as `N8N_WEBHOOK_URL`, or use n8n Cloud.
6. **n8n**: copy `.env.example` values (`AUTOMATION_SHARED_SECRET` — the same value as in Convex — and `CONVEX_SITE_URL`, the `.convex.site` URL) to a `.env` next to `docker-compose.yml`, then `docker compose up -d` and open http://localhost:5678.
   Import `n8n/*.json`, set **Error handler** as the *Error workflow* in the settings of the other two workflows, and activate them.
7. `npm run dev` and open http://localhost:3000.

### Environment variables

| Where | Name | Purpose |
|---|---|---|
| `.env.local` | `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Next.js, Clerk, Convex client |
| Convex env | `CLERK_JWT_ISSUER_DOMAIN` | Verifies Clerk tokens |
| Convex env | `AUTOMATION_SHARED_SECRET` | HMAC key shared with n8n |
| Convex env | `N8N_WEBHOOK_URL` | Where notifications are sent |
| Convex env | `ADMIN_CLERK_IDS` | Comma-separated Clerk ids allowed to act as Admin |
| n8n env | `AUTOMATION_SHARED_SECRET`, `CONVEX_SITE_URL` | Signing and Convex HTTP base URL |

No secret is committed or present in the exported workflow JSON; workflows read them from n8n's environment.

## Security and data-minimization decisions

- **Authorization is enforced in Convex functions**, never only in the UI. Every function calls `requireIdentity`; owner-only actions compare the caller's Clerk subject with the stored owner; admin status is decided server-side from `ADMIN_CLERK_IDS`, not from client data. Users may edit/delete only their own listings, respond only to requests for their own tools. Admins can remove any listing and view all loans; they cannot edit other people's listing content.
- **The public query returns only `name` and `category`** (no owner, description, condition or ids of people).
- **Signed webhooks both ways**: `hex(HMAC_SHA256(secret, "<timestamp>.<body>"))` in `x-lendloop-signature` with `x-lendloop-timestamp`. Receivers verify with a constant-time compare and reject timestamps older than 5 minutes (replay protection).
- **Minimal payloads**: notifications carry the recipient email, tool name, dates and status — no names, ids or descriptions. The overdue endpoint returns only what a reminder needs. Logs record event ids, not message contents or addresses.
- **Idempotent write-backs**: `recordEvent` ignores a repeated `idempotencyKey` (`reminder:<loanId>:<date>`, `notify:<loanId>:<type>`), and the overdue query returns each loan at most once per ~20 hours.
- **Failures are never silent**: Convex retries the webhook 3 times with backoff and records a `failed` automation event on the loan; n8n nodes retry 3 times and an Error handler workflow fires for anything unhandled; failed deliveries are written back as `delivery_failed`.
- Input validation on lengths, dates, overlapping bookings and self-borrowing.

## Bonus implemented

Recent automation activity (notification sent/failed, reminder sent) is shown on each loan.

## Changes needed for production

- Replace the mock delivery nodes with real Email/Slack nodes and use a verified sender domain; store provider credentials in n8n credentials.
- Run n8n behind HTTPS with auth, a persistent database (Postgres) and backups; remove `N8N_SECURE_COOKIE=false`.
- Rotate `AUTOMATION_SHARED_SECRET` periodically and support two active secrets during rotation.
- Move admin assignment to Clerk roles/org metadata, add rate limiting on borrow requests, and add an audit log for admin actions.
- Add automated tests for the Convex functions (authorization matrix), end-to-end tests, CI, and monitoring (e.g. Sentry) with alerting from the error workflow.
- Add notification preferences/unsubscribe and a data-retention policy for loans and automation events.
