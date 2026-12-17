# La Neta hosting on Google Cloud (GCP)

How we plan to run the La Neta server and its databases on Google Cloud, explained in simple words.

The setup is sized for **up to 10,000 registered users**. We expect at most about 1 in 10 of them to be online at the same time (about 1,000 people at peak). For a cloud setup, that is small. We don't need anything complicated: no Kubernetes and no servers to patch by hand.

**Status:** proposal. The cost numbers still need a final check (see [Open questions](#open-questions)).

---

## The big picture

```mermaid
flowchart TB
  U["Players and admins<br/>browser and Telegram"] --> CF["Cloudflare<br/>DNS, firewall, DDoS protection"]
  CF --> LB["Google Load Balancer<br/>one front door"]
  LB --> API["api<br/>Cloud Run"]
  LB --> WORKER["worker<br/>Cloud Run, always 1 copy"]
  TG["Telegram"] --> BOT["telegram-bot<br/>Cloud Run"]

  subgraph vpc["Private network, not reachable from the internet"]
    PG[("PostgreSQL<br/>Cloud SQL")]
    REDIS[("Redis<br/>Memorystore")]
  end

  API --> PG
  API --> REDIS
  WORKER --> PG
  WORKER --> REDIS
  BOT --> PG
  BOT --> REDIS
```

In one sentence: requests come in through Cloudflare and Google's load balancer, our three apps run on **Cloud Run**, and they keep their data in **PostgreSQL** and **Redis**, which sit on a private network that only our apps can reach.

---

## The pieces, one by one

### Cloud Run: where our apps run

Cloud Run takes a Docker image of an app and runs it for us. It starts more copies when traffic goes up and fewer when it goes down. We never manage a server.

| App | What it does | How we run it | Why |
|---|---|---|---|
| `apps/api` | Answers every request from the website, the admin and the webhooks | Always at least **1 copy**, up to **5** | With 1 copy always running, the first visitor never waits for a cold start. Up to 5 copies covers traffic spikes, for example during a big match. |
| `apps/worker` | Live updates (Socket.io), scheduled jobs (cron) and background jobs (BullMQ) | **Exactly 1 copy**, always on | Scheduled jobs must not run twice. If two copies ran, users could get the same email twice. "Always on" keeps the timers and queues running even when nobody is visiting. |
| `apps/telegram-bot` | Replies to Telegram messages | **0 to 1 copy** | Telegram calls us (a webhook). If nobody writes to the bot, nothing runs and we pay nothing. A short delay on the first message is fine. |

**A safety net for scheduled jobs:** during a deploy, Cloud Run briefly runs the old and the new copy of the worker together. To make sure a job still runs only once, every scheduled job first takes a "lock" in Redis, which is like saying "I'm doing this one". If the other copy already holds the lock, it skips the job.

**Live updates (sockets):** the worker keeps an open connection to each browser for live updates. Cloud Run closes these connections after a time limit (we set it to 1 hour). Socket.io reconnects on its own, so users don't notice.

### Cloud SQL: our main database (PostgreSQL)

This is where all the important data lives: users, rewards, comments, campaigns and so on. Google runs PostgreSQL for us: updates, backups and failover.

- **Size:** 2 CPUs and 8 GB of memory. That is plenty for 10,000 users, and we can make it bigger later with one click and a short restart.
- **High availability (HA):** Google keeps a standby copy in a second data center. If the main one fails, the standby takes over within about a minute.
- **Backups:** daily backups, kept for 14 days, plus **point-in-time recovery**. If someone deletes data by mistake at 14:05, we can restore the database as it was at 14:04.
- **Private only:** the database has no public internet address. Only our apps can talk to it.
- **Disk:** starts at 20 GB and grows by itself when it fills up.

**Connection limit:** each app copy opens a few connections to the database (through Prisma). We cap them so the total stays under the database's limit. For example: 5 api copies × 10 connections, plus the worker and the bot, is about 70 connections, which is well under the limit.

### Memorystore: Redis

Redis is a very fast in-memory store. We use it for three things:

1. **Cache:** we keep odds and events from the sportsbooks here, so we don't ask the sportsbooks every time.
2. **Job queues (BullMQ):** for example, "send this email". The api adds the job and the worker picks it up.
3. **Messages between apps:** when the api wants to tell browsers something ("new comment!"), it posts the message to Redis and the worker forwards it to the browsers.

Settings:

- **1 GB** of memory, which is more than enough for now.
- **`noeviction`:** when memory is full, Redis never quietly deletes data. Otherwise we could silently lose queued jobs.
- **Standard tier** (in prod): a standby copy that takes over if the main one fails.
- **Persistence:** Redis saves its data to disk, so a restart doesn't wipe the queues. If we need the strongest option (AOF, which writes every change to disk), we pick **Memorystore for Valkey**, a Redis-compatible version that BullMQ supports.

### The front door: Cloudflare and Google's load balancer

- **Cloudflare** (we already use it) handles our domain names, blocks attacks (DDoS), and runs a firewall (WAF) that filters bad requests. Webhook URLs (`/api/webhooks/*`) skip the firewall so services like Clerk and Telegram are never blocked.
- **Google's load balancer** is the single entry point inside Google. It sends each request to the right app, for example `api.` to the api and the live-updates path to the worker. It gives us one fixed address and works well with sockets.

### Private network (VPC) and a fixed outgoing address

- Our apps, the database and Redis sit on one **private network** (VPC). The database and Redis are not visible from the internet at all.
- **Cloud NAT with a fixed IP (optional):** some partners (a sportsbook API, for example) only accept requests from addresses on their allow list. Cloud NAT makes all our outgoing traffic come from one fixed address that we can give them. We add it only if a partner asks for it.

### Secrets, images and logs

| Service | What it does in simple words |
|---|---|
| **Secret Manager** | A safe for passwords and API keys (Clerk, Resend, database password, etc.). Apps read them when they start. Secrets never go into the code. |
| **Artifact Registry** | A storage shelf for our Docker images: one image per app, per version. |
| **Cloud Logging and Monitoring** | Collects the logs of every app and alerts us if something breaks (for example, if `/api/health` stops answering). **Sentry** still catches code errors, and **Better Stack** still checks uptime. |
| **File uploads** | Stay on **Cloudflare R2** as planned (or move to **Cloud Storage** if we want everything in Google). |

---

## Two copies of everything: prod and staging

We use two separate Google Cloud projects, so a mistake in testing can never touch real users:

| | **Production** (`laneta-prod`) | **Staging** (`laneta-staging`) |
|---|---|---|
| Who uses it | Real players | Us, for testing before release |
| Database | 2 CPUs, HA on | 1 CPU, no HA |
| Redis | Standard (with standby) | Basic (no standby) |
| Apps | api always on | Everything can sleep (0 copies) when unused |

---

## How code gets to production

1. We merge a pull request into `main`.
2. **GitHub Actions** runs lint and tests.
3. It builds one Docker image per app and pushes it to Artifact Registry.
4. It runs the **database migration** (`prisma migrate deploy`) as a one-time Cloud Run Job, so the database is ready before the new code starts.
5. It deploys the new images to Cloud Run. Cloud Run switches traffic to the new version only once the new version is healthy.

GitHub signs in to Google with **Workload Identity Federation**, so no long-lived Google password or key is stored in GitHub.

All of this setup (projects, database, Redis, network, Cloud Run services) is written as code with **Terraform**. That way we can recreate it, review changes in pull requests, and keep staging and prod the same.

---

## Region: where the servers are

Our players are mainly in **Mexico**, so we host in Mexico:

- **First choice: `northamerica-south1` (Querétaro, Mexico).** It is the closest region to our players (the fastest responses), and it has every service we need (checked December 2026 in Google's docs):
  - **Cloud SQL for PostgreSQL:** yes. Our 2-CPU, 8 GB database runs on the Enterprise edition with dedicated cores, which is offered there.
  - **Memorystore for Redis** and **Memorystore for Valkey:** yes, in 3 zones, so the standby copy can sit in a different data center.
  - **Cloud Run:** yes.
- **Fallback: `us-south1` (Dallas).** Close to Mexico and a bit cheaper.

Two things to know about Querétaro:

- **It costs a little more.** Cloud Run puts Querétaro in its higher price tier ("Tier 1"), and other services' prices also vary by region. Compare both regions in the pricing calculator.
- **Google's separate Backup and DR vaults can't spread backups across zones there.** This doesn't affect our backups: Cloud SQL's own daily backups, point-in-time recovery and the nightly copy to Cloudflare R2 all work as planned.

Region support can change, so check Google's location pages again just before we create anything:
[Cloud SQL](https://docs.cloud.google.com/sql/docs/postgres/region-availability-overview) · [Memorystore for Redis](https://docs.cloud.google.com/memorystore/docs/redis/regions) · [Memorystore for Valkey](https://docs.cloud.google.com/memorystore/docs/valkey/locations) · [Cloud Run](https://docs.cloud.google.com/run/docs/locations).

Everything (apps, database and Redis) lives in the **same region**, so they talk to each other fast.

---

## What it costs (rough estimate, per month)

| Item | Prod (USD) |
|---|---|
| Database (Cloud SQL, 2 CPUs, 8 GB, HA) | 200–230 |
| Redis (Memorystore, 1 GB, Standard) | 45–60 |
| Apps (Cloud Run: api, worker, bot) | 90–140 |
| Load balancer | ~20 |
| Other (NAT, images, secrets, logs) | 10–25 |
| **Production total** | **~$370–475** |
| **Staging total** | **~$60–100** |

These are estimates. They are based on US prices, and Querétaro costs a little more, so check them in the [Google Cloud pricing calculator](https://cloud.google.com/products/calculator) for `northamerica-south1`.

**To save money at the start:** run the database without HA until launch (saves about $100/month). Point-in-time recovery still protects the data.

---

## When we grow past 10,000 users

The setup scales without a redesign:

- **More traffic:** raise the maximum number of api copies.
- **Slow database:** give Cloud SQL more CPUs and memory, or add a read replica for reports.
- **More live users:** let the worker run more than one copy. The Socket.io Redis adapter is already planned for this, and the cron locks keep scheduled jobs from running twice.

---

## Open questions

1. Does Google Cloud **replace Railway**? If so, we update `CLAUDE.md` and the target architecture.
2. Do the frontends (`apps/client`, `apps/admin`) also go on Cloud Run, or somewhere else (for example, Vercel)?
3. Is Mexico the main market? If so, we use Querétaro (`northamerica-south1`); if not, we pick the region closest to the main market.
4. Redis or Valkey? This depends on how much we care about never losing a queued job.
