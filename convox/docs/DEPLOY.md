# ConvoCX Production Deploy Runbook

## Prerequisites

Before starting, you need:

- [ ] A Proxmox VE host with at least 8 GB free RAM and 50 GB free disk
- [ ] Cloudflare DNS managing `convocx.com` zone
- [ ] GitHub admin access to `BluespaceNG/ConvoCX` (for Actions secrets)
- [ ] Paystack live account with API keys and plans created
- [ ] A terminal open with `openssl` available (for secret generation)

---

## Phase 1: PVE CT (10 min)

### 1.1 Create the LXC container

From your Proxmox VE web UI or CLI, create a new CT:

```
pct create 200 local:vztmpl/debian-12-standard_12.7-1_amd64.tar.zst \
  --hostname convox-prod \
  --cores 4 \
  --memory 8192 \
  --swap 2048 \
  --rootfs local-lvm:50 \
  --net0 name=eth0,bridge=vmbr0,ip=dhcp \
  --unprivileged 1 \
  --features keyctl=1,nesting=1 \
  --onboot 1
pct start 200
```

| Setting | Minimum | Recommended |
|---------|---------|-------------|
| vCPU | 4 | 6 |
| RAM | 8 GB | 12 GB |
| Disk | 50 GB | 100 GB |
| OS | Debian 12 | Debian 12 |

The `nesting=1` feature is required for Docker inside LXC. The `keyctl=1` feature is needed for Docker's overlay2 storage driver.

### 1.2 Enter the CT and run setup

```bash
pct enter 200
# or ssh into it if you set a static IP

# Download and run the setup script
curl -o setup-ct.sh https://raw.githubusercontent.com/BluespaceNG/ConvoCX/main/convox/scripts/setup-ct.sh
chmod +x setup-ct.sh
./setup-ct.sh
```

The script will:
- Install Docker + Compose
- Configure UFW firewall (SSH only)
- Create the `convox` service user
- Clone the repo to `/opt/convox`
- Copy `.env.production.example` → `.env`
- Create systemd service for auto-start
- Install daily backup cron

---

## Phase 2: Secrets & Configuration (15 min)

### 2.1 Generate all random secrets

Run these on the CT or your local machine:

```bash
openssl rand -hex 32  # for POSTGRES_PASSWORD
openssl rand -hex 32  # for REDIS_PASSWORD
openssl rand -hex 32  # for JWT_SECRET
openssl rand -hex 16  # for GRAFANA_ADMIN_PASSWORD
```

Each invocation gives a different value. Don't reuse the same one.

### 2.2 Create Cloudflare Tunnel

1. Go to https://one.dash.cloudflare.com
2. Zero Trust → Networks → Tunnels → Create a tunnel
3. Name: `convocx-prod`
4. Choose "Docker" as the environment — copy the **token** shown (starts with `eyJ...`)
5. Configure public hostnames:
   - `convocx.com` → `http://traefik:80`
   - `app.convocx.com` → `http://traefik:80`
6. Save

**Important:** Do NOT create DNS records manually in Cloudflare. The tunnel handles DNS automatically when you add public hostnames.

### 2.3 Populate /opt/convox/.env

```bash
nano /opt/convox/.env
```

Fill in every value marked `CHANGE_ME_` or `YOUR_`. The key ones:

| Variable | Source | Notes |
|----------|--------|-------|
| `POSTGRES_PASSWORD` | `openssl rand -hex 32` | Update `POSTGRES_URL` too |
| `REDIS_PASSWORD` | `openssl rand -hex 32` | Update `REDIS_URL` too |
| `JWT_SECRET` | `openssl rand -hex 32` | |
| `PAYSTACK_SECRET_KEY` | Paystack dashboard → Settings → API Keys | Use `sk_live_` key |
| `PAYSTACK_PLAN_*` | Paystack dashboard → Plans | Create Starter/Growth/Business plans first |
| `CF_TUNNEL_TOKEN` | Cloudflare Zero Trust → Tunnels | Starts with `eyJ...` |
| `GRAFANA_ADMIN_PASSWORD` | `openssl rand -hex 16` | |

Leave these **blank** for now (set after first deploy):
- All `TWITTER_*`, `FACEBOOK_*`, `INSTAGRAM_*`, `LINKEDIN_*`, `WHATSAPP_*`, `TELEGRAM_*`, `EMAIL_*`
- All `S3_*` (backups still work locally without S3)

### 2.4 Add CI deploy SSH key

Generate a deploy key on your local machine and add it to the CT:

```bash
# On your LOCAL machine (not the CT)
ssh-keygen -t ed25519 -C "convocx-ci-deploy" -f ~/.ssh/convocx_deploy
ssh-copy-id -i ~/.ssh/convocx_deploy.pub convox@<ct-ip-address>
```

Copy the **private** key (`~/.ssh/convocx_deploy`) — you'll need it for GitHub secrets.

---

## Phase 3: GitHub Actions Secrets (5 min)

Go to: `https://github.com/BluespaceNG/ConvoCX/settings/secrets/actions`

Add these repository secrets:

| Secret Name | Value |
|-------------|-------|
| `DEPLOY_WEBHOOK_SECRET` | Shared secret for the `/api/deploy` webhook (must match `.env` `DEPLOY_WEBHOOK_SECRET`) |
| `GHCR_PAT` | GitHub PAT with `read:packages` scope (or `write:packages` if you push images) |
| `PRODUCTION_HOST` | CT IP address or hostname (for manual SSH only) |
| `PRODUCTION_USER` | `convox` (for manual SSH only) |
| `PRODUCTION_SSH_KEY` | Full contents of `~/.ssh/convox_deploy` (private key) — optional, for manual SSH only |
| `PRODUCTION_DOMAIN` | `convocx.com` |

---

## Phase 4: First Deploy (10 min)

### 4.1 Manual test start

On the CT, verify the stack starts clean:

```bash
su - convox
cd /opt/convox
docker compose --env-file .env -f docker/docker-compose.prod.yml up -d
```

Watch the logs:

```bash
docker compose --env-file .env -f docker/docker-compose.prod.yml logs -f
```

Wait for all services to show healthy. This may take 2-3 minutes on first run (image pulls plus DB migrations).

### 4.2 Health check

```bash
cd /opt/convox
bash scripts/healthcheck.sh
```

Expected output: all checks show `[OK]`.

### 4.3 Verify public access

Open `https://convocx.com` and `https://app.convocx.com` in your browser.

If you get Cloudflare errors:
- Check the Cloudflare Tunnel is `HEALTHY` in the Zero Trust dashboard
- Verify `CF_TUNNEL_TOKEN` in `.env` is correct
- Check `docker logs convox-cloudflared`

### 4.4 First CI-triggered deploy

Push to `main` or trigger manually:

1. Go to `https://github.com/BluespaceNG/ConvoCX/actions/workflows/deploy.yml`
2. Click "Run workflow"
3. Select branch `main`, environment `production`
4. Click "Run workflow"

This builds images in CI, pushes to GHCR, and calls the deploy webhook on the CT to pull the images and restart the stack.

---

## Phase 5: Post-Deploy Setup (20 min)

### 5.1 Connect channels natively (no external inbox)

LEGAL 2026-12-06: the external inbox provider was removed. Channels are
connected directly in the ConvoCX dashboard — no separate provider admin,
no provider API token, no provider account ID.

1. Sign in at `https://app.convocx.com` → Channels → Add channel
2. WhatsApp: use Embedded Signup (Meta OAuth), or paste WABA credentials
3. Email: use Gmail OAuth, or enter IMAP/SMTP credentials
4. Messenger/Instagram: use Meta OAuth, or paste a page access token
5. Telegram/TikTok/SMS/website: enter the channel credentials per the
   platform form; website gives you a widget key for the embed script

Verify a channel row shows `connected` in Channels → Settings.

### 5.3 Verify billing works

1. Create a test account on `https://app.convocx.com`
2. Go to Billing → select a plan
3. You should be redirected to Paystack's checkout page
4. On Paystack, use test card number `4084084084084081` with any future expiry and CVC

---

## Phase 5.5: [COMPLETED — HISTORICAL] Decommission legacy chatwoot.convocx.com hostname (CON-509)

> LEGAL 2026-12-06: this section is a historical record of a completed step.
> Do NOT run the commands below — the external inbox provider (Portal/Chatwoot
> containers, tunnels, and hostnames) has been fully removed from the stack.
> `portal.convocx.com` / `chatwoot.convocx.com` no longer exist.

After the Chatwoot → Portal migration (CON-500), the legacy `chatwoot.convocx.com` hostname must be removed from the Cloudflare Tunnel so the ConvoCX-branded `portal.convocx.com` hostname is the only public Portal ingress.

1. On the CT, run the decommission script with a Cloudflare API token:

   ```bash
   export CF_API_TOKEN="your-token-from-product-lead"
   bash /opt/convox/scripts/decommission-chatwoot-hostname.sh production
   ```

   The script will:
   - Remove the `chatwoot.convocx.com` route from the `convocx-portal` and `convocx-chatwoot` tunnels.
   - Delete the Cloudflare DNS CNAME for `chatwoot.convocx.com`.
   - Update `/opt/convox/docker/.env.production` so `PORTAL_DOMAIN=portal.convocx.com`.

2. Recreate the portal containers so the new `FRONTEND_URL` is picked up:

   ```bash
   cd /opt/convox/docker
   docker compose --env-file .env.production -f docker-compose.prod.yml up -d --force-recreate portal portal-worker
   ```

3. Verify the decommission:

   ```bash
   # Legacy hostname should NOT return HTTP 200 (expect 404/530/DNS error)
   curl -I https://chatwoot.convocx.com

   # Canonical hostname should still return HTTP 200
   curl -I https://portal.convocx.com
   ```

If the legacy hostname still resolves after a few minutes, ask the Product Lead to confirm the DNS record was removed in the Cloudflare dashboard.

## Phase 6: Monitoring & Alerts (10 min)

### 6.1 Access Grafana

1. Update the Cloudflare Tunnel to add `monitor.convocx.com` → `http://traefik:80`
2. Or SSH tunnel to the CT: `ssh -L 3200:localhost:3200 convox@<ct-ip>`
3. Open `http://localhost:3200`
4. Login with `admin` / your `GRAFANA_ADMIN_PASSWORD`

### 6.2 Check Prometheus targets

SSH tunnel or update Cloudflare tunnel, then:
- `http://localhost:9090/targets` — all should be `UP`

### 6.3 Test backups

```bash
cd /opt/convox
sudo -u convox bash scripts/backup.sh
ls -la backups/
```

---

## Rollback Procedure

### Automated rollback (preferred)

Every deploy pushes SHA-tagged images (`sha-<sha>-backend`, `sha-<sha>-frontend`) to GHCR for immutable rollback targets. The CT tracks deployed SHA in `/opt/convox/.deploy-current` and `/opt/convox/.deploy-previous`.

**Option A: CI-triggered rollback**

1. Go to `https://github.com/BluespaceNG/ConvoCX/actions/workflows/deploy.yml`
2. Click **"Run workflow"**
3. Branch `main`, **Action:** `rollback`, **Target:** `production`
4. (Optional) Enter a specific 7-character **SHA to rollback to**; leave blank to roll back to the previous deployment
5. Click **"Run workflow"**

The CI job calls the `/api/deploy` webhook on the CT, which pulls the SHA-tagged image, retags it, and redeploys. No direct SSH access is required.

**Option B: Manual rollback on the CT**

```bash
su - convox
cd /opt/convox

# Rollback to previous deployment (reads .deploy-previous)
bash scripts/rollback-convocx.sh production

# Rollback to a specific commit SHA
bash scripts/rollback-convocx.sh production abc1234

# List deployment history
bash scripts/rollback-convocx.sh production list
```

The script authenticates with GHCR, pulls SHA-tagged images, retags them as `main-backend` / `main-frontend`, redeploys with `--pull never`, runs health checks, and updates tracking files.

**What rollback does NOT do:** It does not reverse database migrations. If the rollback target requires an older schema, restore from a backup (below).

### Database restore (if schema mismatch)

```bash
cd /opt/convox
tar -xzf backups/convox_backup_<timestamp>.tar.gz -C /tmp/restore
docker exec -i convox-postgres psql -U convox -d convox < /tmp/restore/postgres_dump.sql
```

---

## Troubleshooting Quick Reference

| Symptom | Check |
|---------|-------|
| Cloudflare 502 | `docker logs convox-cloudflared` — is the tunnel token valid? |
| Cloudflare 502 | `docker logs convox-traefik` — is Traefik resolving backend/frontend? |
| 404 on app.convocx.com | `docker logs convox-frontend` — did the SPA build fail? |
| API returns 500 | `docker logs convox-backend` — check DB connection, JWT secret |
| Portal not loading channels | `docker logs convox-portal` — check DB migrations ran |
| Postgres won't start | `docker logs convox-postgres` — check disk space, permissions |
| Deploy/rollback workflow fails | Check GitHub Actions logs — usually webhook secret mismatch, GHCR token expired, or `deploy-webhook` container down |
| Disk full | `docker system prune -af` — removes unused images/containers |

---

## URL Summary (post-deploy)

| Service | URL | Notes |
|---------|-----|-------|
| Landing page | `https://convocx.com` | Static marketing site |
| App (SPA) | `https://app.convocx.com` | User-facing unified inbox |
| API | `https://app.convocx.com/api/health/live` | Health check endpoint |
| Portal admin | Internal only | Access via `docker exec` or SSH tunnel |
| Traefik dashboard | Internal `:8080` | Reverse proxy dashboard |
| Prometheus | Internal `:9090` | Metrics |
| Grafana | Internal `:3200` | Dashboards |

---

## Estimated Total Time: 1.5 hours

- Phase 1 (CT creation + setup): 10 min
- Phase 2 (Secrets + config): 15 min
- Phase 3 (GitHub secrets): 5 min
- Phase 4 (First deploy + verify): 10 min
- Phase 5 (Post-deploy setup): 20 min
- Phase 6 (Monitoring): 10 min
- Buffer: 20 min
