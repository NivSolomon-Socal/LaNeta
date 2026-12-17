# La Neta: GCP hosting requirements

![La Neta hosting on GCP](architecture.svg)

- **Load:** 10K registered users, 3K active users at peak
- **Region:** `northamerica-south1` (all resources). Fallback: `us-south1`
- **Projects:** `laneta-prod`, `laneta-staging`

## Resources

| Resource | Production | Staging |
|---|---|---|
| Cloud Run `api` | 1 vCPU, 1 GiB, min 1, max 10, concurrency 80 | 1 vCPU, 512 MiB, min 0, max 2 |
| Cloud Run `worker` | 1 vCPU, 1 GiB, min = max = 1, instance-based billing, session affinity, timeout 3600s | 0.5 vCPU, 512 MiB, min = max = 1, instance-based billing |
| Cloud SQL PostgreSQL (Enterprise, private IP) | 2 vCPU, 8 GB, 20 GB SSD auto-grow, HA, PITR, 14-day backups | 1 vCPU, 3.75 GB, 10 GB SSD, no HA, 7-day backups |
| Memorystore Redis/Valkey (private IP) | 1 GB, Standard tier, `noeviction`, persistence (AOF preferred) | 1 GB, Basic tier, `noeviction` |
| Cloud NAT + reserved static IP | Required | Required (separate IP) |
| GCS bucket (backups) | Standard class, 30-day lifecycle, private | — |
| Secret Manager, Artifact Registry | Required | Required |

## Network

- Direct VPC egress from every Cloud Run service, egress = all traffic
- All outbound traffic (external APIs, outgoing webhooks) through Cloud NAT static IP
- `api` ingress: internal + load balancer
- Cloudflare (DNS, WAF, DDoS) → Global external ALB, serverless NEGs
- Routes: `/api` → `api`, `/socket.io` → `worker`
- ALB backend timeout 3600s
- WAF bypass for `/api/webhooks/*`

## Schedulers (`worker`, `America/Mexico_City`, Redis lock per job)

| Job | Schedule |
|---|---|
| `odds-watchlist` | Every 30 min |
| `tremendous-stuck-orders` | Every 30 min |
| `hot-game-alerts` | Mon and Thu, 09:00 |
| `digest` | Mon, 09:00 |
| `email` (BullMQ consumer) | Always on |

## Environment variables

- **Type:** Secret = Secret Manager, Plain = Cloud Run env var.
- **Stage:** where the variable is needed. Build = only to build the Docker image, Run = only in the running Cloud Run service, Build+Run = both.
- **Build needs no variables:** `api` (`next build`) and `worker` build with an empty environment, so every variable below is Run only.
- **Per environment:** separate values for prod and staging.
- **(later):** added when the feature is ported.

### `api` + `worker`

| Variable | Type | Stage | Value |
|---|---|---|---|
| `DATABASE_URL` | Secret | Run | Cloud SQL private IP, `?connection_limit=10` |
| `REDIS_URL` | Secret | Run | Memorystore private IP |
| `CLERK_SECRET_KEY` | Secret | Run | |
| `CLERK_JWT_KEY` | Plain | Run | |
| `CLERK_AUTHORIZED_PARTIES` | Plain | Run | Frontend origins |
| `INTERNAL_API_KEY` | Secret | Run | Same in `api` and `worker` |
| `RESEND_API_KEY` | Secret | Run | |
| `UNSUBSCRIBE_SECRET` | Secret | Run | Same as laneta-server |
| `ALERT_EMAIL` | Plain | Run | Email address that receives alerts |
| `EMAIL_FROM`, `EMAIL_REPLY_TO`, `CLIENT_URL`, `APP_BASE_URL`, `ADMIN_BASE_URL`, `EMAIL_LOGO_URL`, `FOUNDER_PHOTO_URL`, `ADMIN_NOTIFY_EMAILS` | Plain | Run | Staging: staging URLs |
| `TREMENDOUS_API_KEY` (later) | Secret | Run | |
| `TREMENDOUS_ENABLED`, `TREMENDOUS_BASE_URL`, `TREMENDOUS_CAMPAIGN_ID`, `TREMENDOUS_FUNDING_SOURCE_ID`, `TREMENDOUS_DELIVERY_METHOD`, `TREMENDOUS_MAX_AMOUNT`, `TREMENDOUS_LOW_BALANCE_CENTS` (later) | Plain | Run | |
| `OPENAI_API_KEY` (later) | Secret | Run | |
| `POSTHOG_API_KEY` (later) | Secret | Run | |
| `POSTHOG_HOST` (later) | Plain | Run | |

### `api`

| Variable | Type | Stage | Value |
|---|---|---|---|
| `ALLOWED_ORIGINS` | Plain | Run | Frontend origins |
| `CLERK_WEBHOOK_SECRET` | Secret | Run | |
| `RESEND_WEBHOOK_SECRET` | Secret | Run | |
| `SPORTS_API_URL`, `SPORTS_VENDORS`, `SPORTS_DEFAULT_VENDOR` | Plain | Run | |
| `SPORTS_API_KEY` | Secret | Run | |
| `SPORTS_FEED_VENDORS`, `SPORTS_FEED_URL` | Plain | Run | Optional |
| `PERPLEXITY_API_KEY` | Secret | Run | Optional |
| `TREMENDOUS_WEBHOOK_SECRET` (later) | Secret | Run | |
| `GENIUS_POSTBACK_SECRET` (later) | Secret | Run | |

### `worker`

| Variable | Type | Stage | Value |
|---|---|---|---|
| `API_URL` | Plain | Run | Internal `api` URL (required) |
| `CORS_ORIGINS` | Plain | Run | Frontend origins |
| `NODE_ENV` | Plain | Run | `production` |
| `ODDS_MOVEMENT_EMAILS`, `ODDS_EMAIL_MIN_HOURS` | Plain | Run | Optional |
