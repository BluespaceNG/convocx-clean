# ConvoCX Stress / Load Test Plan

Goal: know how the platform behaves when real agents are in calls, sending messages,
using AI, and running Growth Agent research/sends at the same time — and find the
first bottleneck before users do.

**Never run destructive or high-load tests against production.** Use an isolated
staging environment (or a load-test clone of CT500/CT104) with:

- **Mail sink**: Mailpit / local SMTP+IMAP container; never real recipient addresses.
- **No external sends**: Growth sends only to internal sink addresses; playbook daily
  cap set low (e.g. 30) for normal load, high (200) only for dedicated send tests.
- **AI variants**: run the heavy suite in **Growth Templates-only mode** (0 tokens,
  deterministic); separately run a small controlled **AI mode** test with a capped
  OpenAI budget to measure provider latency/token usage. Load tests must not burn
  unbounded credits.
- **Research fixture**: public fixture pages reachable over HTTPS (SSRF guard blocks
  localhost/private IPs). Cache research or run fixture campaigns; do not point load
  at third-party websites.
- **Cleanup**: test account/workspace with seeded data; delete after.

## 1. What is under test

| Path | Components | Primary risk |
|---|---|---|
| **Inbox / human channels** | API reads/writes, conversations/messages tables, Redis pub/sub, WS/SSE, email poller (Gmail/IMAP), social pollers | DB pool saturation, Redis fan-out, poller overlap, API latency |
| **Email & social send/reply** | `sendEmailReply`, Gmail API / SMTP, webhooks, media attachments | Provider rate limits, slow SMTP/HTTP, retries, queue buildup |
| **Calls / Phone & QA** | Call events/webhooks, recordings, transcription/AI summaries, QA queue | Large payloads, storage/transcode, webhook bursts |
| **AI features** | Brand Voice / reply suggestions / widget AI / summaries (OpenAI) | Provider latency, AI credits, token spend, blocking calls |
| **Growth reads/calendar** | `/api/outreach/overview`, `/leads`, `/insights`, `/playbook`, `/calendar` | Heavy SQL aggregates, N+1 queries, workspace isolation |
| **Growth scheduling/worker** | `processDueOutreachSchedules` (60s tick), DB lease `schedule_lock_until`, send guardrails, SMTP/IMAP | Due-backlog throughput, double-send prevention, retries, daily caps |
| **Growth research/run** | Website fetch (2 pages/lead, 4.5s timeout), optional OpenAI call, DB writes | External fetch latency, concurrency 3/campaign, DB/CPU, AI credits |
| **Migrations/backups** | Postgres size/growth, backup duration under load | Disk IO, vacuum/bloat |

## 2. Baseline environment & metrics

Record target CT specs (CPU/RAM/disk), Postgres pool size/limits, Redis, container count,
and traffic mix before testing. Monitor:

- **App**: `/api/metrics` (HTTP rate/latency/5xx), container CPU/mem, Node event loop lag,
  DB pool busy/waiting, scheduled worker run duration and backlog (`approved` drafts with
  `scheduled_at <= now()` not sent).
- **Postgres**: QPS (select/insert/update), active connections, slow queries
  (`pg_stat_statements` if enabled), locks/deadlocks, CPU, IO, table/index bloat.
- **Redis**: ops/sec, memory, subscriber lag.
- **External**: SMTP/Gmail errors, OpenAI p95 latency/tokens/429s, webhook failures.
- **Guardrails**: growth daily cap hits, suppression checks, compliance lint rejects,
  scheduler retries/failures, AI credit ledger.

Proposed SLOs (tune after baseline): read APIs p95 < 500 ms, write/send-schedule p95 < 1.5 s,
research run returns normally for 25 leads without timeouts, 5xx < 0.1%, error rate < 0.5%,
no duplicate scheduled sends, worker lag < 60 s at expected peak.

## 3. Test stages

Run each stage after a health check and wait for steady state between stages.

| Stage | Duration | Traffic / virtual users | Purpose |
|---|---|---|---|
| **S0 Smoke** | 2 min | 2–5 VUs | Verify auth, seeding, sinks, metrics, no external sends |
| **S1 Baseline** | 5 min | 20 VUs blended reads (Inbox + Growth read script) | Healthy latency baseline; capture p50/p95/p99 |
| **S2 Expected peak** | 15 min | 100 VUs mixed: 35% inbox reads, 15% reply/send to sink, 15% inbound webhooks, 10% AI small calls, 10% Growth reads/calendar, 5% schedule/due send (cap enabled), 5% research (templates mode), 5% call events | Confirm platform handles normal business peak |
| **S3 Stress** | 15 min | 300 VUs, same mix; 20 research leads/min; 50 webhooks/s; scheduler due backlog (~100 draft sends) | Find degradation points and queue behavior |
| **S4 Spike** | 5 min | 0 → 300 VUs in 60 s; webhook burst 1000 events; campaign run 25 leads | Recovery, rate-limit behavior, no data loss |
| **S5 Soak** | 60 min | 100 VUs steady expected mix | Memory/connection leaks, table growth, worker drift |
| **S6 Breakpoint** | until limit | Ramp +50 VUs every 2 min until p95 > 2 s or error rate > 2% | Identify max safe capacity + graceful failure |
| **S7 Recovery** | 10 min | Drop to baseline, verify queues drain, scheduled sends deliver once, health 200 | Confirm no stuck leases/duplicates |

## 4. Traffic mix guidance

For full-platform calls/messages/AI/Growth, combine tools:
- **Growth read probe**: `convox/scripts/loadtest/growth-load.mjs` (dependency-free, read-only;
  prints RPS/latency percentiles/errors). Example:
  ```bash
  BASE_URL=https://staging.convocx.com TOKEN="$(cat /tmp/opencode/fbtoken.txt)" \
  CONCURRENCY=20 DURATION_SECONDS=60 ERROR_RATE_MAX=0.01 \
  node convox/scripts/loadtest/growth-load.mjs
  ```
  **Rate limiter note (staging probe 2026-12-18):** the app `generalLimiter` defaults to
  **100 requests/minute per IP** (`RATE_LIMIT_GENERAL_MAX`, see `middleware/rateLimit.ts`).
  A 5-concurrency read probe attempted 68 RPS, got 92 × `200` (p95 ≈ 99 ms) then 598 × `429`.
  For real stress runs, raise `RATE_LIMIT_GENERAL_MAX` on the dedicated staging load-test
  instance (or distribute source IPs / allowlist the load generator) and track `429`s
  separately from 5xx; do not raise production defaults for testing.
- **Inbox/call/AI scenarios**: k6 or Artillery against staging using real API shapes;
  include WebSocket/SSE connections for live inbox clients, webhook endpoints for message/call
  events, and sink SMTP/IMAP for sends. Keep all recipients on sink domains.
- **Scheduler test**: seed approved drafts with `scheduled_at` spread across the next
  minute; verify due rows are claimed once (`schedule_lock_until`), sent once, retries obey
  bucket/cap rules, and campaign auto-follow-up schedules respect timezone/window/days.
- **Research test**: create campaigns with fixture domains in templates mode; measure research
  wall time, DB writes, CPU, SSRF/HTTP timeout behavior. Do not run against real external sites.

## 5. Expected bottlenecks & mitigations to watch

1. **Postgres connection pool / heavy overview queries** → indexes already exist on
   outreach leads/drafts/activities; watch `overview` counts and `insights` CTEs under high
   concurrency; add caching/materialized counters if needed.
2. **Research web fetches** → bounded 4.5s timeout, 2 pages/lead, campaign concurrency 3;
   isolate research in queues/workers if staging shows event-loop/CPU pressure.
3. **Email/SMTP/Gmail** → providers throttle; daily cap + scheduler retries protect users.
   Multi-mailbox rotation/warm-up is a Phase 3B improvement for higher volume.
4. **Scheduled send backlog** → 60s tick, 25 per tick default. For >1,500 sends/minute raise
   batch/interval or run dedicated worker; DB lease prevents double-sends.
5. **OpenAI RPM/TPM** → credits and one call/lead bound spend; template fallback keeps flow
   alive on 429/errors. Use capped budget in AI stress variant.
6. **Redis pub/sub/websockets** → measure fan-out with many concurrent inbox tabs; shard/scale
   if subscriber lag grows.

## 6. Reporting template

For each stage record: VUs, duration, total requests, RPS, error rate, latency p50/p95/p99/max,
DB/Redis/container peak, worker backlog/retries, AI tokens/credits, any 5xx trace IDs, and a
go/no-go recommendation with the next bottleneck ticket.
