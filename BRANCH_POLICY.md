# ConvoCX — Repository Layout & Branch Policy

**Scope:** Phase 0 (Days 1–3) task 1 — repo layout, branch policy, CI/CD pipeline.
**Contract:** PRD v6.1 (`prd` doc on CON-828), decisions D6/D12, §5.13 FR-13.1–13.4; 30-day outline (`roadmap-30d`), Phase 0.
**Status:** Live. Staging (`staging.convocx.com`) healthy; pipeline green.

---

## 1. Monorepo layout

Single GitHub repository `BluespaceNG/ConvoCX`. Application code lives under `convox/`; operational configs at repo root.

```
convox/
├── backend/                 # Node.js + TypeScript Express API (Dockerfile, migrations, routes)
├── frontend/                # React + TypeScript + Vite web app (Dockerfile)
├── docker/                  # Docker Compose configs
│   ├── docker-compose.yml           # local development
│   ├── docker-compose.staging.yml   # staging overrides
│   └── docker-compose.prod.yml      # production stack
├── .github/workflows/       # CI/CD pipelines
│   ├── ci.yml               # typecheck, lint, test, security audit, e2e, docker build
│   └── deploy.yml           # build & push GHCR, deploy staging/production, rollback
├── monitoring/              # Prometheus + Grafana configs + alert rules
├── scripts/                 # operational scripts (deploy, backup, restore, healthcheck, tunnel)
├── infra/                   # shared infra configs, deployment runbook
├── .env.example             # environment template
├── Makefile                 # common operations
└── README.md
```

---

## 2. Branch model

| Branch | Environment | Deploy behavior | Updated via |
|---|---|---|---|
| `develop` | **staging** (`staging.convocx.com`) | **Auto-deploy on merge** | Feature branches via PR |
| `main` | **production** (`app.convocx.com`) | **Manual review gate**; deploys after merge | Reviewed PRs from `develop` / hotfix branches |
| `feature/*`, `fix/*`, `chore/*` | — | CI only (lint/test/build) | Pushed to GitHub, PR into `develop` |

Rules (PRD D6 / D12 / FR-13.3):
- **Staging auto-deploy:** any merge to `develop` triggers `deploy-staging` → build + push GHCR → deploy webhook → `staging.convocx.com`.
- **Main requires manual review:** production changes are gated by PR review. **Critical changes are approved by the Human board; patches are approved by the CTO.** No direct pushes to `main`.
- **Production promotion** is an explicit, reviewed step — never an implicit push.

---

## 3. CI/CD pipeline

### 3.1 CI (`ci.yml`) — on every PR and push to `main`/`develop`
1. **Type check** — backend + frontend (`tsc --noEmit`)
2. **Lint** — backend + frontend ESLint
3. **Tests** — backend unit/integration (Postgres + Redis service containers), frontend tests
4. **Security scan** — `npm audit` (critical blocks CI)
5. **E2E** — Playwright against full stack (migrations + mock portal + backend + frontend)
6. **Docker build** — backend + frontend images (buildx, GHCR cache)

### 3.2 Deploy (`deploy.yml`)
- **Build & push:** builds `develop-*` / `main-*` images plus immutable `sha-<short>-*` tags to `ghcr.io/bluespaceng/convocx/convox`.
- **deploy-staging:** on push to `develop` → async webhook `https://staging.convocx.com/api/deploy` (Bearer `DEPLOY_WEBHOOK_SECRET`), polls until success.
- **deploy-production:** on push to `main` (reviewed PR merge) or manual `workflow_dispatch` → webhook `https://app.convocx.com/api/deploy`.
- **rollback:** `workflow_dispatch` with `action: rollback` + optional SHA, per environment.

### 3.3 Image tagging (for rollback)
- `develop-backend` / `develop-frontend` — current staging
- `main-backend` / `main-frontend` — current production
- `sha-<short>-backend` / `sha-<short>-frontend` — immutable per-commit (rollback targets)

---

## 4. Environments

| Env | URL | GitHub Environment | Secrets |
|---|---|---|---|
| staging | `staging.convocx.com` | `staging` | `DEPLOY_WEBHOOK_SECRET` |
| production | `app.convocx.com` | `production` | `DEPLOY_WEBHOOK_SECRET` |

Deploy uses the async `convox-deploy` webhook container (see `infra/deployment-runbook.md` §"ConvoCX Product Stack"); GitHub Actions does not SCP to the hosts.

---

## 5. Status check

Verified live (2026-09-22):
- `staging.convocx.com` → HTTP 200; `/api/health` → `healthy` (postgres/redis/portal ok)
- `app.convocx.com` → HTTP 200
- Latest `Build & Deploy` run (main): **success**
- Latest `CI` run (main + develop): **success**

*End of document.*