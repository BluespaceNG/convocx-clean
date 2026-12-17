# ConvoCX Production Deployment Guide

Step-by-step guide for deploying ConvoCX on a PVE LXC container behind Cloudflare Tunnel.

---

## Prerequisites

- A Proxmox VE host with an LXC container (Debian 12 or Ubuntu 22.04/24.04)
- Root SSH access to the CT
- Recommended specs: 4+ vCPU, 8+ GB RAM, 30+ GB disk
- A domain name managed on Cloudflare (free tier is fine)
- A GitHub account with access to container registry (GHCR)

---

## Phase 1: Automated Setup (on the CT)

### 1.1 Copy and run the setup script

```bash
# SSH into the CT as root
ssh root@<your-ct-ip>

# Run the setup script (you only need the bare URL; requirements are installed in-script)
curl -sSL https://raw.githubusercontent.com/BluespaceNG/ConvoCX/main/convox/scripts/setup-ct.sh -o /tmp/setup-ct.sh
bash /tmp/setup-ct.sh https://github.com/BluespaceNG/ConvoCX.git
```

**What this does:**
- Installs Docker Engine + Docker Compose plugin
- Configures UFW (SSH only inbound -- Cloudflare Tunnel handles all public traffic)
- Creates a `convox` service user with Docker group membership
- Sets up SSH for CI deploy key access
- Creates directory structure at `/opt/convox`
- Clones the source code
- Creates `/opt/convox/.env` from the production template
- Configures Docker log rotation (max 20 MB, 5 files)
- Creates `convox.service` systemd unit for auto-start on boot
- Sets up daily backup cron at 2am UTC
- Prints resource summary and warnings

### 1.2 Verify the .env was created

```bash
ls -la /opt/convox/.env
# Should show: -rw------- 1 convox convox ...
```

If `.env` is missing, it was generated inline from defaults. Confirm with:

```bash
stat /opt/convox/.env
```

---

## Phase 2: Fill in Secrets

> **Secrets vault (FR-10.1, CON-835):** secret values never live in the repo.
> Provision them with the vault script instead of hand-editing `.env`:

```bash
# Generates strong secrets into /opt/convox/secrets (root-only, chmod 600)
# and renders /opt/convox/.env (chmod 600) from the production template.
sudo bash /opt/convox/scripts/vault-secrets.sh

# Re-generate the generated secrets (does not touch provider-fetched ones)
sudo bash /opt/convox/scripts/vault-secrets.sh --rotate

# Render .env to stdout at deploy time (vault stays on the CT)
sudo bash /opt/convox/scripts/vault-secrets.sh --print-env
```

`scripts/scan-secrets.sh` runs in CI on every push and fails if a plaintext
secret or a tracked `.env`/`secrets/` file appears in the repo.

### 2.1 Verify the .env was created

```bash
ls -la /opt/convox/.env
# Should show: -rw------- 1 root root ...
```

### 2.2 Edit the .env file (manual override / external provider values)

```bash
sudo nano /opt/convox/.env
```

> The vault script already fills everything below. Use this table only when
> overriding a value or entering an external provider key that the vault
> cannot generate (Paystack, Meta, etc.).

**Required -- must be filled (marked CHANGEME):**

| Variable | How to generate |
|---|---|
| `POSTGRES_PASSWORD` | `openssl rand -hex 32` |
| `REDIS_PASSWORD` | `openssl rand -hex 32` |
| `POSTGRES_URL` | Update with your POSTGRES_PASSWORD |
| `REDIS_URL` | Update with your REDIS_PASSWORD |
| `JWT_SECRET` | `openssl rand -hex 32` |
| `GRAFANA_ADMIN_PASSWORD` | `openssl rand -hex 32` |

**Optional -- platform integrations (only if using those channels):**

| Variable | Source |
|---|---|
| `PAYSTACK_SECRET_KEY` | Paystack Dashboard → Settings → API Keys |
| `TWITTER_CLIENT_ID` / `TWITTER_CLIENT_SECRET` | Twitter Developer Portal |
| `FACEBOOK_APP_ID` / `FACEBOOK_APP_SECRET` | Meta Developer Portal |
| `WHATSAPP_ACCESS_TOKEN` | Meta Business Settings → WhatsApp |
| `TELEGRAM_BOT_TOKEN` | @BotFather on Telegram |

### 2.3 Add the CI deploy SSH key

```bash
echo 'ssh-ed25519 AAA...your-public-key...' >> /home/convox/.ssh/authorized_keys
```

This is used by GitHub Actions to SSH in and run `docker compose up -d` on deploy.

---

## Phase 3: Cloudflare Tunnel

**You do NOT need to install `cloudflared` on the host CT.** It runs inside Docker as a container.

### 3.1 Option A: API-driven (automated, recommended)

```bash
# 1. Create an API token at https://dash.cloudflare.com/profile/api-tokens
#    Template: "Create Custom Token"
#    Permissions needed:
#      Account:Cloudflare Tunnel:Edit
#      Zone:DNS:Edit
#      Zone:Zone:Read
#    Account Resources: Include → your account
#    Zone Resources: Include → Specific zone → convocx.com

# 2. Export the token and create the tunnel
export CF_API_TOKEN="your-api-token-here"

# 3. Create tunnel, set DNS, and populate .env in one go
bash /opt/convox/scripts/cloudflare-tunnel.sh create convocx-prod
bash /opt/convox/scripts/cloudflare-tunnel.sh dns convocx-prod app.convocx.com "http://traefik:80"
bash /opt/convox/scripts/cloudflare-tunnel.sh env convocx-prod >> /opt/convox/.env

# 4. Verify
bash /opt/convox/scripts/cloudflare-tunnel.sh health convocx-prod
bash /opt/convox/scripts/cloudflare-tunnel.sh list
```

### 3.2 Option B: Manual (Cloudflare Dashboard)

1. Go to https://one.dash.cloudflare.com
2. Navigate to: Zero Trust → Networks → Tunnels
3. Click **"Create a tunnel"**
4. Name it: `convocx-prod`
5. Choose environment: **Docker** (this gives you the installer command)
6. **Copy ONLY the token** -- it looks like `eyJhIjoi...`
   - The full command will look like: `docker run cloudflare/cloudflared tunnel run --token eyJhIjoi...`
   - You only need the `eyJhIjoi...` part
7. Paste into `.env`: `CF_TUNNEL_TOKEN=eyJhIjoi...`

### 3.3 Configure public hostnames

In Cloudflare Zero Trust → Tunnels → click on `convocx-prod` → Public Hostnames:

| Subdomain | Service | Notes |
|---|---|---|
| `app.convocx.com` | `http://traefik:80` | Main app |
| `convocx.com` | `http://traefik:80` | Landing page |
| `staging.convocx.com` | `http://traefik:80` | Staging (add after staging deploy) |

**Important:** The service URL is `http://traefik:80` (Docker internal service name in the compose network). Traefik routes to the correct container based on the `Host()` rules in its labels.

---

## Phase 4: GHCR Authentication

The container images are pulled from `ghcr.io/bluespaceng/convocx/*`. If they are private:

```bash
echo 'YOUR_GITHUB_PERSONAL_ACCESS_TOKEN' | docker login ghcr.io -u YOUR_GITHUB_USERNAME --password-stdin
```

The PAT needs `read:packages` scope (and `write:packages` if you're also building and pushing).

---

## Phase 5: Test Start

### 5.1 Pull images and start

```bash
cd /opt/convox
docker compose --env-file .env -f docker/docker-compose.prod.yml pull
docker compose --env-file .env -f docker/docker-compose.prod.yml up -d
```

### 5.2 Watch the logs

```bash
docker compose --env-file .env -f docker/docker-compose.prod.yml logs -f

# Or watch a specific service:
docker compose --env-file .env -f docker/docker-compose.prod.yml logs -f backend
```

### 5.3 Verify health

Wait ~30 seconds for all services to initialize, then run:

```bash
bash /opt/convox/scripts/healthcheck.sh
```

Expected output: all checks show green `[OK]`.

### 5.4 Verify from outside

```bash
curl -I https://app.convocx.com/api/health/live
# Should return HTTP 200
```

### 5.5 Restart behavior

The stack auto-starts on boot via systemd:

```bash
systemctl status convox

# Manual restart after config changes:
systemctl restart convox

# View logs:
journalctl -u convox -f
```

---

## Phase 6: GitHub Actions CI/CD

### 6.1 Add repository secrets

Go to your GitHub repo → Settings → Secrets and variables → Actions → New repository secret:

| Secret | Value |
|---|---|
| `DEPLOY_WEBHOOK_SECRET` | Shared secret for the `/api/deploy` webhook (same value in `.env` `DEPLOY_WEBHOOK_SECRET`) |
| `GHCR_PAT` | GitHub Personal Access Token with `read:packages` scope (or `write:packages` if you also push images) |
| `PRODUCTION_HOST` | IP address of the CT (kept for manual SSH access only) |
| `PRODUCTION_USER` | `convox` (kept for manual SSH access only) |
| `PRODUCTION_SSH_KEY` | Private deploy key (contents of `~/.ssh/id_ed25519` on your machine) — optional, for manual SSH only |
| `PRODUCTION_DOMAIN` | `app.convocx.com` |

### 6.2 Branching model and trigger deploy (CON-494)

Two long-lived branches map to the two environments:

| Branch | Environment | How it updates | Image tags |
|---|---|---|---|
| `develop` | staging (`staging.convocx.com`) | PRs from feature branches; push auto-deploys staging | `develop-backend`, `develop-frontend` |
| `main` | production (`app.convocx.com`) | merge from `develop` **only when the Product Lead explicitly asks**; push auto-deploys production | `main-backend`, `main-frontend` |

Working rules:

1. **Always raise PRs against `develop`.** Never open feature PRs against `main`.
2. **Never push to `main` unless the Product Lead asked for a production release.** A release is: merge `develop` → `main` (fast-forward or PR), which builds `main-*` images and deploys production.
3. Every push to `develop` or `main` builds branch-scoped images (`<branch>-backend/-frontend` plus immutable `sha-<short>-*`) and auto-deploys its environment via the deploy webhook.
4. Manual deploy/rollback: GitHub Actions → "Build & Deploy" → Run workflow from the branch that owns the environment (`develop` for staging, `main` for production), choose action (`deploy`/`rollback`) and target.

The CI job calls the **standalone async deploy webhook** on the CT (`POST /api/deploy` → `202`, then polls `GET /api/deploy` until `state` is `success`/`failed`); it does not need direct SSH access. The webhook runs as the isolated `convox-deploy` compose project (`convox-deploy-webhook` container) so a stack redeploy can never kill the deploy mid-flight, and it executes `/opt/convox/scripts/deploy-convocx.sh <env>`, which pulls the branch-scoped images and recreates the stack.

> The legacy synchronous `POST /api/internal/deploy` route on the backend is **superseded** — a sync response cannot survive the backend container being recreated by its own deploy (and the backend image lacks `bash`). Do not point CI at it.

### 6.3 Deployment cadence, hygiene & release gates

Use this cadence for steady-state operation:

| When | What | Owner |
|---|---|---|
| Every feature/fix | Branch from `develop` → PR into `develop` → CI green → squash/merge; delete feature branch | Engineer |
| On merge to `develop` | Auto build + staging deploy webhook; verify `/api/health/live`, key flows, migration log | Author / QA |
| On release request | Open temporary `release/promote-main-YYYYMMDD…` PR from `develop` into `main`; approve; merge; verify production deploy + post-deploy backup | Release owner |
| Weekly (Sun 03:30 UTC) | Run `scripts/docker-hygiene.sh` on staging & production CTs (prunes stopped containers ≥24h, old images ≥72h, build cache ≥7d; never touches running containers/volumes) | DevOps |
| Weekly | Review Dependabot/audit warnings, error budget, disk/memory trends, pending Meta/Paystack webhooks | DevOps |
| Monthly | Execute a backup-restore drill to an isolated restore target; record RTO/RPO | DevOps |
| Per release | Run [docs/LAUNCH_CHECKLIST.md](docs/LAUNCH_CHECKLIST.md) for launch-gated changes; confirm blockers are clear | Product + Engineering |

**Hotfix path:** branch from `main` for an urgent production fix, PR into
`main` only with explicit Product Lead approval, then cherry-pick/merge the fix
back into `develop` so staging matches. Never force-push `main` or `develop`.

**Hygiene rules:** never run `docker system prune --volumes`; the active
deploy-webhook project (`convox-deploy`) and named Postgres/Redis volumes must
survive deploys. `scripts/docker-hygiene.sh` is scoped to safe prune filters.
Pin production rollbacks to immutable `sha-<short>-*` tags and keep at least the
last 5 release images for rapid rollback.

**Admin setup references:**
- Phone / QA / AI configuration & retention: [docs/PHONE_QA_AI_SETUP.md](docs/PHONE_QA_AI_SETUP.md)
- WhatsApp calling approvals: [docs/WHATSAPP-CALLING.md](docs/WHATSAPP-CALLING.md)
- Public launch gates: [docs/LAUNCH_CHECKLIST.md](docs/LAUNCH_CHECKLIST.md)

---

## Phase 7: Post-Deploy Verification

- [ ] `https://app.convocx.com` loads the login page
- [ ] `https://app.convocx.com/api/health/live` returns 200
- [ ] `docker compose --env-file /opt/convox/.env -f /opt/convox/docker/docker-compose.prod.yml ps` shows all services `healthy` or `running`
- [ ] Grafana is running: `http://<ct-ip>:3200` (internal only; tunnel if you want remote access)
- [ ] Backup cron is active: `crontab -l -u convox`

---

## Phase 8: Rollback

### 8.1 Automated rollback (CI)

Trigger a rollback from GitHub Actions without SSH access:

1. Go to `https://github.com/BluespaceNG/ConvoCX/actions/workflows/deploy.yml`
2. Click **"Run workflow"**
3. Select branch `main`
4. **Action:** `rollback`
5. **Target environment:** `staging` or `production`
6. (Optional) **SHA to rollback to:** leave blank to roll back to the previous deployment, or enter a specific 7-character commit SHA
7. Click **"Run workflow"**

The CI job calls the same `/api/deploy` webhook used by deploys, passing `action: rollback`. The webhook pulls the SHA-tagged image from GHCR, retags it, and redeploys. It reads the previous SHA from `/opt/convox/.deploy-previous` when no explicit SHA is provided.

### 8.2 Manual rollback (on the CT)

SSH into the CT and run the rollback script directly:

```bash
ssh convox@<ct-ip>
cd /opt/convox

# Rollback to the previous deployment (automatic)
bash scripts/rollback-convocx.sh production

# Rollback to a specific commit SHA
bash scripts/rollback-convocx.sh production abc1234

# List deployment history
bash scripts/rollback-convocx.sh production list
```

**What the script does:**
- Authenticates with GHCR using `GITHUB_TOKEN` or `GHCR_TOKEN`
- Pulls SHA-tagged images (`sha-<sha>-backend`, `sha-<sha>-frontend`)
- Retags them as `main-backend` / `main-frontend` locally
- Redeploys with `docker compose up -d --pull never`
- Runs backend and frontend health checks
- Updates `.deploy-current` / `.deploy-previous` tracking files

### 8.3 What rollback does NOT do

- Does NOT reverse database migrations. If the rollback target requires an older schema, you must restore from a backup manually.
- Does NOT rollback infrastructure services (Postgres, Redis, Traefik, Cloudflared). Those are stateful and pinned to stable tags.

### 8.4 Database restore (if schema mismatch)

```bash
cd /opt/convox
tar -xzf backups/convox_backup_<timestamp>.tar.gz -C /tmp/restore
docker exec -i convox-postgres psql -U convox -d convox < /tmp/restore/postgres_dump.sql
```

### 8.5 GHCR token for rollback

The rollback script needs GHCR credentials. Set one of:
- `export GHCR_TOKEN=<classic-pat>` (repo read-only scope is sufficient)
- `export GITHUB_TOKEN=<token>` (CI sets this automatically)

## Troubleshooting

### .env not created after setup

If `/opt/convox/.env` is still missing, generate it manually:

```bash
cp /opt/convox/.env.production.example /opt/convox/.env 2>/dev/null || \
nano /opt/convox/.env
```

The setup script now has a hard fallback that generates `.env` from inline defaults even if `.env.production.example` is absent.

### cloudflared container exits

This usually means the `CF_TUNNEL_TOKEN` is wrong or missing. Check:

```bash
docker compose --env-file /opt/convox/.env -f /opt/convox/docker/docker-compose.prod.yml logs cloudflared
# Look for: "ERR Failed to create tunnel" → token is invalid
# Or: "INF Registered tunnel connection" → tunnel is working
```

### Port 80/443 already in use

You should NOT have anything listening on 80/443 on the host. UFW was configured to only allow SSH. If something else is bound, find and stop it:

```bash
ss -tlnp | grep -E ':(80|443) '
```

### Can't pull GHCR images

Ensure you ran `docker login ghcr.io` and the token hasn't expired (classic PATs can expire; fine-grained tokens need `read:packages` scope).

---

## Service Map

| Service | Internal Port | Accessible via |
|---|---|---|
| Backend API | 3001 | `http://traefik:80/api` → Cloudflare Tunnel → https://app.convocx.com/api |
| Frontend SPA | 80 (nginx) | `http://traefik:80` → Cloudflare Tunnel → https://app.convocx.com |
| Landing page | 80 (nginx) | `http://traefik:80` → Cloudflare Tunnel → https://convocx.com |
| Postgres | 5432 | Internal Docker network only |
| Redis | 6379 | Internal Docker network only |
| Traefik dashboard | 8080 | Internal only (VPN/SSH tunnel) |
| Prometheus | 9090 | Internal only |
| Grafana | 3200 | Internal only |

---

## Next After Deployment

1. Connect channels (WhatsApp via Embedded Signup, email via Gmail OAuth, or manual tokens) in Channels settings
2. Configure OAuth apps for social media platforms
3. Set up Paystack webhooks in the Paystack dashboard
4. Test end-to-end: send a message → verify it appears in the inbox → reply
5. Monitor via Grafana dashboards for errors/performance
