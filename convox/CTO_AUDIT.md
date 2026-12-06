# CTO Launch Readiness Audit — 2026-07-09

**Auditor:** CTO (ac4e7a55)  
**Scope:** Architecture, security, scalability, infrastructure, CI/CD  
**Base:** Product QA audit (QA_STATUS.md) rated 9/10 — all SEV-1 product blockers resolved. This audit covers what the QA surface audit didn't: the technical foundation.

---

## Overall Assessment

**Confidence: 7/10 for GTM** — The codebase is solid for an MVP, but I identified 2 SEV-1 security blockers and 9 SEV-2 items that should be fixed before or immediately after launch. The architecture is well-structured, the stack choices are appropriate, and the CI pipeline is battle-tested. Engineering capacity is the constraint — I'm prioritizing ruthlessly.

---

## SEV 1 — Security Blockers (must fix before GTM launch)

### S1. No rate limiting on any endpoint
**Files:** `backend/src/index.ts` (entire API surface)  
**Impact:** Auth endpoints (`/login`, `/register`) are unprotected against brute force attacks. An attacker can attempt unlimited password guesses or account enumeration.  
**Fix:** Add `express-rate-limit` middleware: 5 req/min on login, 3 req/min on register. 100 req/min general rate limit.  
**Owner:** Founding Engineer  
**Effort:** 1h

### S2. JWT secret can default to empty string — app boots without auth
**File:** `backend/src/config/index.ts:30`  
**Impact:** If `JWT_SECRET` is not set in production, the app starts with `jwt.secret = ''`. JWT tokens will be signable with empty string, effectively disabling authentication. No startup guard exists.  
**Fix:** Add startup validation in `index.ts` or `config/index.ts` that rejects empty JWT_SECRET in non-development environments with a clear error message and `process.exit(1)`.  
**Owner:** Founding Engineer  
**Effort:** 30m

---

## SEV 2 — Should Fix (before launch or day-1 patch)

### S3. Registration flow missing database transaction ✅ RESOLVED (CON-68)
**File:** `backend/src/routes/auth.ts:47-73`, `backend/src/routes/team.ts:171-264`  
**Impact:** Account INSERT succeeds but user INSERT fails → orphaned account row. Race condition between email uniqueness check and INSERT (no unique constraint with advisory lock).  
**Fix:** Both register and team/join wrapped in `pool.connect()` + `BEGIN/COMMIT/ROLLBACK` transaction. `UNIQUE` constraint on `users.email` already exists in schema.  
**Owner:** Founding Engineer  
**Effort:** 1h

### S4. Portal webhook has no HMAC signature verification ✅ RESOLVED (CON-69)
**File:** `backend/src/routes/webhooks.ts:113-184`  
**Resolution:**
- Added `verifyPortalWebhookSignature()` in `services/portal.ts:595` using `crypto.createHmac('sha256')` with `timingSafeEqual` comparison, following the same pattern as Paystack webhook verification.
- Added `PORTAL_WEBHOOK_SECRET` env var with backward-compatible fallback — when not configured, verification is skipped (preserving existing behavior).
- Webhook route at `webhooks.ts:116` checks `X-Portal-Signature` header, verifies the HMAC, and returns 400 (missing header) / 401 (invalid signature) on failure.
- Added raw body preservation via Express `verify` callback on the webhook-specific JSON parser.
- 13 tests pass including 3 HMAC-specific tests (missing header, invalid signature, valid signature).
- **Commit:** `6039a33`
- **Owner:** Founding Engineer  
- **Effort:** 1h

### S5. Missing global Express error handler ✅ RESOLVED (CON-75)
**File:** `backend/src/index.ts:64-75,103-118`  
**Resolution:**
- Express error-handling middleware `(err, req, res, next)` added after all routes at line 64. Uses `categorizeError()` utility for consistent error codes. Strips stack traces in production (`config.isProduction`), exposes raw error messages in development.
- `process.on('unhandledRejection')` handler added in `start()` at line 111 — logs full reason with pino logger without crashing.
- `process.on('uncaughtException')` handler added at line 115 — logs and exits with code 1.
- Full test coverage in `backend/src/utils/errors.test.ts` covering all 8 error codes, system error patterns, and edge cases (null/undefined/non-Error inputs).
**Owner:** Founding Engineer  
**Effort:** Done

### S6. No backend Docker healthcheck in production
**File:** `convox/docker/docker-compose.prod.yml:104-154`  
**Impact:** Docker cannot detect when the backend process is hung but alive. If the Node event loop is blocked, containers won't be restarted. PostgreSQL and Redis have healthchecks but the app doesn't.  
**Fix:** Add Docker healthcheck to backend service: `curl -f http://localhost:3001/api/health/live || exit 1`  
**Owner:** DevOps Engineer  
**Effort:** 15m

### S7. No application-level Prometheus metrics
**Files:** Entire backend  
**Impact:** We have infrastructure metrics (postgres-exporter, redis-exporter, Traefik) but zero application metrics. We can't observe request duration by endpoint, error rates by status code, active WebSocket connections, or Portal API call latency. The only metric we expose is the health endpoint via Prometheus scraping.  
**Fix:** Add `prom-client` to backend, expose `/metrics` endpoint, instrument: HTTP request duration histogram, HTTP error counter by status code, WebSocket connection gauge, Portal API call duration.  
**Owner:** Founding Engineer  
**Effort:** 2h

### S8. No request body size limits ✅ RESOLVED (CON-72)
**File:** `backend/src/index.ts:32-41`  
**Resolution:**
- Global `express.json()` and `express.urlencoded()` use `config.maxBodySize` (default `'100kb'`, configurable via `MAX_BODY_SIZE` env var)
- `/api/webhooks` route gets explicit `express.json({ limit: '5mb' })` applied before the global parser for Portal payloads
- Nginx mirrors this: `/api/webhooks/` → `client_max_body_size 5m`, `/api/` → `client_max_body_size 100k`
- `MAX_BODY_SIZE=100kb` documented in `.env.example` and `setup-ct.sh` inline template
**Owner:** Founding Engineer  
**Effort:** Done

### S9. No deploy rollback automation ✅ RESOLVED
**Files:** `convox/.github/workflows/deploy.yml`, `scripts/rollback-convocx.sh`, `DEPLOY.md`
**Resolution:** 
- Added `rollback-staging` and `rollback-production` jobs to `deploy.yml` (workflow_dispatch with action selector)
- Created `scripts/rollback-convocx.sh` — server-side rollback script with SHA-tagged image pull, retag, redeploy, health checks, and deploy tracking
- Every deploy now pushes SHA-tagged images (`sha-<sha>-backend`, `sha-<sha>-frontend`) to GHCR for immutable rollback targets
- Deploy jobs record current/previous SHA in `/opt/convox/.deploy-current` and `/opt/convox/.deploy-previous`
- Rollback procedure documented in `DEPLOY.md` (CI-triggered and manual on-CT)
**Owner:** DevOps Engineer  
**Effort:** Done

### S10. Portal API client uses no connection keep-alive ✅ RESOLVED (CON-74)
**File:** `backend/src/services/portal.ts`  
**Impact:** Every Portal API call creates a new HTTP connection via `fetch()`. Under load (multiple conversations, webhooks firing), this could exhaust available sockets or add latency.  
**Fix:** Use a shared `http.Agent` with `keepAlive: true` or configure `fetch` with a custom agent.  
**Owner:** Founding Engineer  
**Effort:** 1h
**Resolution:** Added shared `undici.Agent` with `keepAlive: true` (max 128 connections, 60s max idle, 30s TCP keepalive). All `fetch()` calls in the Portal service now reuse connections via the shared dispatcher.

### S11. Redis pub/sub scaling overhead per WebSocket connection
**File:** `backend/src/ws/server.ts:70`  
**Impact:** Each WebSocket connection calls `redisClient.duplicate()` creating a new Redis subscriber. At 1,000 concurrent users, that's 1,000 Redis connections. The Redis `maxmemory 512mb allkeys-lru` policy means pub/sub channels could be evicted under memory pressure (though pub/sub data isn't subject to eviction, the connection overhead still matters).  
**Fix:** Document scaling limit. For launch traffic (<100 concurrent), this is fine. Flag for post-launch: consider a shared subscriber pattern or Redis Cluster.  
**Owner:** CTO (document) / Founding Engineer (post-launch)  
**Effort:** N/A (accept as launch scope)

---

## SEV 3 — Defer (post-launch polish)

### S12. Cloudflared uses `latest` tag — unpinned
**File:** `convox/docker/docker-compose.prod.yml:3`  
**Fix:** Pin to a specific version tag.  
**Owner:** DevOps Engineer  
**Effort:** 5m

### S13. Redis password visible in process list
**File:** `convox/docker/docker-compose.prod.yml:82`  
**Impact:** `--requirepass ${REDIS_PASSWORD}` shows password in `ps aux`. Low risk in containerized environment but violates least-privilege.  
**Fix:** Use Redis `ACL` file or pass password via `REDISCLI_AUTH` env var.  
**Owner:** DevOps Engineer  
**Effort:** 30m

### S14. Frontend errors not forwarded to backend for centralized logging
**Impact:** Frontend JS errors are console-only. No way to detect client-side breakage in production.  
**Fix:** Add `window.onerror` handler that POSTs errors to `/api/errors/client`. De-prioritize PII before sending.  
**Owner:** Designer & Frontend Lead  
**Effort:** 2h

### S15. 42 `no-explicit-any` lint warnings in backend, 36 in frontend
**Files:** 78 files total  
**Impact:** Code quality. Not a launch blocker but adds friction for new engineers.  
**Fix:** Batch-fix in a dedicated PR.  
**Owner:** Founding Engineer  
**Effort:** 2h

---

## Architecture Fit Assessment

| Decision | Verdict | Notes |
|----------|---------|-------|
| Node/TS/Express backend | Correct | Matches team skills, fast iteration, adequate for MVP scale |
| React/Vite frontend | Correct | Fast builds, modern tooling |
| PostgreSQL | Correct | ACID, JSONB for platform metadata, full-text search |
| Redis for pub/sub + cache | Correct | Right tool for real-time messaging |
| Portal as channel microservice | Acceptable | Avoids building channel integrations from scratch. AGPL boundary is clean. |
| JWT auth (7-day expiry) | Acceptable for MVP | No refresh token rotation. Accept for launch, add post-launch. |
| Paystack (NGN-only) | Acceptable | Product decision. Multi-currency/Stripe is post-launch. |
| Docker Compose (not K8s) | Correct for v0.1 | K8s is overkill until >10 services or multi-region. |
| Cloudflare Tunnel ingress | Correct | Zero open ports, DDoS protection free. |
| Traefik reverse proxy | Correct | Docker-native, Prometheus metrics built-in. |
| No API versioning | Acceptable for v0.1 | Add `/api/v1` prefix before first breaking change. |
| File-based SQL migrations (not ORM) | Acceptable | Simple, auditable. Consider Knex or Drizzle ORM post-launch. |

---

## Scalability Horizon

**Holds for first 1,000 accounts** with the following caveats:
- **PostgreSQL**: max 20 connections in pool → good for ~200 concurrent API requests. Add PgBouncer at 500+ accounts.
- **Redis**: 512MB with allkeys-lru → fine for caching. WebSocket subscriber connections (1 per user) are the bigger concern. At 1,000 concurrent WS connections, Redis connection count becomes the bottleneck.
- **Portal**: Single Rails instance with Sidekiq → adequate for moderate message volume. Portal scales horizontally with shared Redis.
- **Node.js**: Single process, single thread. Fine for API serving. Would need PM2 cluster mode or multiple replicas for CPU-bound work (not applicable yet).

**What breaks first at scale:**
1. Redis pub/sub connection count (WebSocket → Redis 1:1)
2. Portal API latency under high webhook volume
3. PostgreSQL connection pool saturation

---

## Rollback Path

- **Docker images are immutable and tagged**: GHCR keeps all images. Rollback = `docker compose up` with previous tag.
- **Database migrations are forward-only**: No down migrations exist. A bad migration requires restore from backup.
- **Infrastructure as code**: `setup-ct.sh` is idempotent. PVE snapshots provide CT-level rollback.
- **Automated rollback**: `workflow_dispatch` with `rollback` action triggers `scripts/rollback-convocx.sh` on the CT. SHA-tagged images in GHCR serve as immutable rollback targets. Tracking files record current/previous deploy SHA.

---

## Remaining Work (Consolidated from QA + CTO Audit)

### SEV-1 (must fix before launch — 1.5h)
| ID | Item | Owner | Effort |
|----|------|-------|--------|
| S1 | Rate limiting on auth endpoints | Founding Engineer | 1h |
| S2 | JWT_SECRET startup validation | Founding Engineer | 30m |

### SEV-2 (should fix before or immediately after launch — 8.25h)
| ID | Item | Owner | Effort |
|----|------|-------|--------|
| S3 | Registration DB transaction | Founding Engineer | 1h | ✅ Done (CON-68) |
| S4 | Portal webhook HMAC verification | Founding Engineer | 1h | ✅ Done (CON-69) |
| S5 | Global Express error handler | Founding Engineer | 1h |
| S6 | Backend Docker healthcheck | DevOps Engineer | 15m |
| S7 | App-level Prometheus metrics | Founding Engineer | 2h |
| S8 | ~~Explicit body size limits~~ | Founding Engineer | ✅ Done |
| S9 | ~~Deploy rollback automation/docs~~ | DevOps Engineer | ✅ Done |
| S10 | Portal API keep-alive | Founding Engineer | 1h |
| QA-P1 | Error message categorization | Founding Engineer | 2h |
| QA-P2 | Dynamic proration currency | Founding Engineer | 1h |

### SEV-3 / Post-Launch
| ID | Item | Owner | Effort |
|----|------|-------|--------|
| S12 | Pin cloudflared tag | DevOps Engineer | 5m |
| S13 | Redis password via config | DevOps Engineer | 30m |
| S14 | Frontend error forwarding | Designer & Frontend Lead | 2h |
| S15 | Fix `no-explicit-any` warnings | Founding Engineer | 2h |
| QA-P3 | Cookie consent banner | Designer & Frontend Lead | 2h |
| QA-P4 | Password reset flow | Founding Engineer | 3h |
| QA-P5 | Account deletion mechanism | Founding Engineer | 2h |
| QA-P6 | Shared icon component refactor | Designer & Frontend Lead | 2h |

---

## New Org Chart (Engineering)

```
CTO (ac4e7a55) ← NEW — reports to Product Lead (CEO)
├── Founding Engineer (3bd9a3cb) ← now reports to CTO
│   ├── QA Engineer Test Infra (ff7e8e57)
│   ├── QA Engineer Manual (97b15241)
│   ├── Product Quality QA (adecc96d)
│   ├── Design QA (c4c3644a)
│   └── Designer (420b401a)
├── DevOps Engineer (de53f19e) ← now reports to CTO
├── QA Engineer Product (f714ea81) ← now reports to CTO
└── Design QA Product (86656691) ← now reports to CTO
```

Agent instruction files updated: all 4 engineering agents now have CTO reporting lines. Designer already flows through Founding Engineer. Growth, Operations, Legal/Compliance teams unchanged.

---

## Next Actions

1. **Create child issues** for SEV-1 and SEV-2 items assigned to Founding Engineer and DevOps Engineer
2. **Product Lead review** of CTO audit findings and launch priority call
3. **Founding Engineer** starts on SEV-1 items immediately (rate limiting + JWT_SECRET guard)
