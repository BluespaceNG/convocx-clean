# ConvoCX

Unified messaging inbox platform — consolidate social media, chat, web, and email messages into one interface.

## Architecture

```
convox/
├── backend/                 # Node.js + TypeScript Express API
│   ├── src/
│   │   ├── config/          # App configuration, logger
│   │   ├── db/              # Database clients, migrations
│   │   ├── routes/          # API route handlers
│   │   └── index.ts         # Server entry point
│   ├── Dockerfile
│   └── package.json
├── frontend/                # React + TypeScript + Vite
│   ├── src/
│   └── Dockerfile
├── docker/                  # Docker Compose configs
│   ├── docker-compose.yml           # Local development
│   ├── docker-compose.prod.yml      # Production stack
│   └── docker-compose.staging.yml   # Staging overrides
├── .github/workflows/       # CI/CD pipelines
│   ├── ci.yml               # Type check, lint, test, build
│   └── deploy.yml           # Build, push, deploy to staging/prod
├── monitoring/              # Prometheus + Grafana configs
├── scripts/                 # Operational scripts
│   ├── setup.sh             # First-time dev setup
│   ├── backup.sh            # Database + Redis backup
│   └── healthcheck.sh       # Service health verification
├── .env.example             # Environment template
├── Makefile                 # Common operations
└── README.md
```

## Quick Start

```bash
# 1. Set up environment
cp .env.example .env
# Edit .env with your configuration

# 2. Install dependencies
cd backend && npm install
cd ../frontend && npm install

# 3. Start databases
docker compose -f docker/docker-compose.yml up -d postgres redis

# 4. Start services
cd backend && npm run dev    # API on :3001
cd frontend && npm run dev   # UI on :3000
```

## Docker Deployment

```bash
# Development (full stack)
make -C convox dev

# Production
make -C convox prod

# Staging
make -C convox staging
```

## CI/CD Pipeline

- **CI** (`ci.yml`): Runs on PRs and pushes to main/develop — type check, lint, tests, Docker build
- **Deploy** (`deploy.yml`): Builds and pushes Docker images to GHCR, deploys to staging automatically on main, production via manual trigger

## Monitoring

- **Prometheus**: Scrapes metrics from backend, Postgres, Redis, Traefik
- **Grafana**: Dashboards provisioned automatically (port 3200 in prod)
- **Health endpoints**:
  - `/api/health` — full health check (DB + Redis)
  - `/api/health/live` — liveness probe
  - `/api/health/ready` — readiness probe

## Backup

```bash
# Local backup
make -C convox backup

# Local + S3 upload
make -C convox backup-s3
```

Backups include PostgreSQL dump and Redis RDB snapshot. Local backups retained for 14 days.

## Environment Variables

See `.env.example` for all configuration options. Key groups:

| Group | Variables |
|-------|-----------|
| App | `NODE_ENV`, `APP_PORT` |
| Postgres | `POSTGRES_HOST`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` |
| Redis | `REDIS_HOST`, `REDIS_PASSWORD` |
| Auth | `JWT_SECRET` |
| Deploy | `PRODUCTION_DOMAIN`, `STAGING_DOMAIN`, `ACME_EMAIL` |
| Backup | `S3_ENDPOINT`, `S3_BACKUP_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` |
