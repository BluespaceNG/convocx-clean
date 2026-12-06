# Lead Magnet Integration Pipeline — Deployment Runbook

## Overview

Deployment guide for the Mautic/n8n/Tracardi integration pipeline for lead magnet lead capture.

**Pipeline flow:**
```
Landing Page → WordPress REST API → Mautic (contact creation) → n8n webhook
                                                                  → Lead scoring
                                                                  → Frappe CRM (Lead record)
                                                                  → Email notification (hot leads)
                                                                  → Tracardi (event logging)
```

---

## Prerequisites

- Docker Compose stack running (see `infra/docker-compose.yml`)
- All service URLs configured in `.env`:
  - `MAUTIC_URL` — Mautic instance URL
  - `N8N_WEBHOOK_URL` — n8n webhook endpoint URL
  - `FRAPPE_API_URL` — Frappe site URL
  - `TRACARDI_API_URL` — Tracardi API URL
  - `MAILER_FROM` — From address for sales email notifications
  - `SALES_EMAIL` — Sales team email for hot lead alerts
  - `FRAPPE_API_KEY` / `FRAPPE_API_SECRET` — Frappe CRM API credentials

---

## Deployment Steps

### Step 1: Deploy n8n Workflow

1. Open n8n editor at `https://n8n.yourdomain.com`
2. Create a new workflow
3. Import `infra/n8n/workflow-process-mautic-lead.json`
4. Configure credentials:
   - **Tracardi API**: Set `TRACARDI_API_URL` environment variable
   - **Frappe CRM**: Set `FRAPPE_API_URL`, `FRAPPE_API_KEY`, `FRAPPE_API_SECRET`
   - **Email**: Configure n8n SMTP credentials or set environment variables
5. Set environment variables in n8n settings:
   ```
   TRACARDI_API_URL=http://marketing-tracardi:8181
   FRAPPE_API_URL=http://frappe:8000
   FRAPPE_API_KEY=your_key
   FRAPPE_API_SECRET=your_secret
   MAILER_FROM=noreply@bluespace.ng
   SALES_EMAIL=sales@bluespace.ng
   ```
6. Activate the workflow
7. Note the webhook URL: `https://n8n.yourdomain.com/webhook/process-mautic-lead`

### Step 2: Configure Mautic

1. Log in to Mautic at `https://mautic.yourdomain.com`
2. Create custom fields (Configuration → Field Manager):
   - `lead_source` (text)
   - `calculator_results` (textarea)
   - `company_size` (select)
   - `email_volume` (select)
   - `lead_score` (number)
   - `lead_tier` (select)
   - `nurture_status` (select)
3. Create segments (Segments → New):
   - `Cost Calculator Leads` — filter: `lead_source = cost_calculator`
   - `PDF Download Leads` — filter: `lead_source = comparison_pdf`
   - `Website Visitors` — filter: `lead_source = website`
4. Configure API credentials (Settings → API Credentials):
   - Create OAuth2 or Basic Auth credentials
5. Set n8n webhook URL in Mautic:
   - Settings → Webhooks → New
   - URL: `https://n8n.yourdomain.com/webhook/process-mautic-lead`
   - Trigger: Form Submit
   - Categories: Lead Management

### Step 3: Configure WordPress

1. Ensure the Bluespace theme is active
2. Add constants to `wp-config.php`:
   ```php
   define('MAUTIC_API_URL', 'https://mautic.yourdomain.com');
   define('N8N_WEBHOOK_URL', 'https://n8n.yourdomain.com/webhook/process-mautic-lead');
   ```
3. Create WordPress pages:
   - **Marketing Stack Cost Calculator** → Template: `Marketing Stack Cost Calculator`
   - **Thank You** → Template: `Thank You`
4. Set page slugs:
   - Calculator: `/tools/marketing-stack-cost-calculator/`
   - Thank You: `/thank-you/` (with child pages for each form type)

### Step 4: Configure Tracardi

1. Open Tracardi API at `https://tracardi.yourdomain.com`
2. Create event sources using `infra/tracardi/event-source-config.json`:
   - Source: `website` (web, client-side tracking)
   - Source: `website-forms` (webhook, server-side from n8n)
   - Source: `n8n` (webhook, server-side scoring events)
3. Create event types:
   - `page_view`, `form_interaction`, `lead_captured`, `lead_scored`, `lead_submitted`, `content_engagement`, `lead_magnet_interaction`
4. Create segments:
   - Calculator Users, Comparison Researchers, Hot Leads, Abandoned Forms, Repeat Visitors
5. Configure profile schema from `infra/tracardi/profile-schema.json`

### Step 5: Client-Side Tracking

The Tracardi client-side tracking is loaded via `assets/js/analytics.js`.
Update it with the correct Tracardi JS snippet:

```html
<script src="https://tracardi.yourdomain.com/tracker.js" data-source-id="website"></script>
```

---

## Verification Checklist

### 1. WordPress → Mautic
- [ ] POST to `/wp-json/bluespace/v1/mautic-form-submit` returns 200 with `redirect_url`
- [ ] Contact appears in Mautic contacts with correct `lead_source`
- [ ] Contact is assigned to the correct segment

### 2. Mautic → n8n
- [ ] Mautic webhook fires on form submit
- [ ] n8n workflow receives payload and processes lead
- [ ] Lead is assigned correct score and tier

### 3. n8n → Frappe CRM
- [ ] Frappe Lead record created with name, email, company, source
- [ ] Custom fields populated: `custom_lead_score`, `custom_lead_tier`

### 4. n8n → Email Notification
- [ ] Hot leads (score >= 40) trigger email to SALES_EMAIL
- [ ] Email contains all relevant lead details

### 5. n8n → Tracardi
- [ ] `lead_captured` event logged in Tracardi
- [ ] `lead_scored` event logged with score and tier

### 6. Error Handling
- [ ] Missing email returns 400 with descriptive error
- [ ] Retry mechanism: 3 attempts with 5-minute intervals
- [ ] Dead-letter-queue logs failures to Tracardi

---

## Rollback Plan

1. **n8n**: Deactivate the `process-mautic-lead` workflow in n8n editor
2. **Mautic**: Disable the webhook in Settings → Webhooks
3. **WordPress**: Remove `N8N_WEBHOOK_URL` constant from `wp-config.php`
4. **Tracardi**: Deactivate event sources `website-forms` and `n8n`
5. **Data cleanup**: Delete test leads from Frappe CRM, Mautic, and Tracardi

---

## Appendix: S3 Content Sync (Docker Sidecar)

**Purpose**: Syncs brand assets, design tokens, lead magnets, and issue documents from local `content/` and Postgres to S3 every 3 minutes so the hosted site reflects the latest assets without manual uploads.

**Schedule**: Every 3 minutes via Docker sidecar container (`marketing-content-sync`)

**Architecture**:
```
Docker sidecar (every 3m loop) → sync-content-to-s3.js → S3 (Garage/MinIO)
                                    ├── Static files: content/{brand,lead-magnets,shared}/
                                    ├── DB documents: Postgres issue_documents → content/*.md
                                    └── Manifest: _sync-manifest.json (tracks checksums/revs)
```

**Components**:
- `infra/docker-compose.yml` — `content-sync` service (node:20-alpine, 3-minute loop)
- `infra/sync-content-to-s3.js` — Node.js engine (S3 client, retry logic, incremental sync via manifest)
- `infra/document-sync-config.json` — Maps issue documents to friendly S3 paths
- `infra/scripts/sync-content-to-s3.sh` — Shell wrapper for ad-hoc runs (detached from sidecar)

**Configuration** (from project root `.env`):
| Variable | Description | Default |
|---|---|---|
| `S3_ENDPOINT` | S3-compatible endpoint URL | `http://192.168.1.92:3900` |
| `S3_BUCKET` | Target bucket | `paperclip` |
| `S3_REGION` | Region identifier | `garage` |
| `CONTENT_SYNC_INTERVAL` | Sync interval in seconds | `180` |

**Commands**:
```bash
# Run once (manual)
make -C infra sync

# Tail live sync log (sidecar uses docker logs)
docker logs -f marketing-content-sync

# Verify in health check
make -C infra health
```

**Recovery**:
- The sidecar container restarts automatically (`restart: unless-stopped`)
- The manifest file prevents re-uploading unchanged content
- Retry logic (2 retries, 2s delay) handles transient S3 errors
- If stale (>5m), `healthcheck.sh` reports a warning

**Monitoring**: The healthcheck.sh script checks that the sync log was written to within the last 5 minutes. Run `make health` to verify. Container logs use json-file driver with 10m max-size / 3 files rotation.

## ConvoCX Product Stack — `/opt/convox` Sync Mechanism

The ConvoCX product stack (backend, frontend, portal, monitoring, backups) is deployed from `/opt/convox` on each target CT. The GitHub Actions `deploy.yml` workflow does **not** SCP files to the host. Instead, it triggers an async webhook on the standalone `convox-deploy` container, which runs the local deployment scripts in `/opt/convox`.

### Deployment flow

1. **GitHub Actions** builds backend/frontend images and pushes them to GHCR.
2. **GitHub Actions** calls `https://<env>.convocx.com/api/deploy` with `Authorization: Bearer $DEPLOY_WEBHOOK_SECRET`.
3. **The `convox-deploy` webhook** (container `convox-deploy-webhook`, project `convox-deploy`) runs `scripts/deploy-convocx.sh <env>` inside the `/opt/convox` checkout.
4. **`deploy-convocx.sh`** pulls the new GHCR images and runs `docker compose up` from `/opt/convox/docker`.
5. **`deploy-convocx.sh`** copies host-level scripts (`backup.sh`, `restore-convocx.sh`, `healthcheck.sh`, `backup-prometheus-exporter.cjs`, etc.) from `/opt/convox/scripts` to `/opt/convox/scripts` (the deployed copy is the source of truth).

### What is NOT synced automatically

- The `docker/.env.{staging,production}` files are created once during CT provisioning and are **not** overwritten by deploys.
- `/opt/convox` itself is a deployed copy of the repo. It is updated by the deploy webhook only when it pulls new images; it does not `git pull` before each deploy. If you need to update compose files or host scripts manually, copy them into `/opt/convox` and restart the stack, or trigger a new deploy so the existing sync step copies the files.
- For one-off infra migrations (e.g., portal volume migration), copy the script to `/opt/convox/scripts/` and run it directly.

### Updating `/opt/convox` manually

```bash
# On the target CT as convox user
scp -P <ssh-port> -i <ci-key> docker/docker-compose*.yml convox@<host>:/opt/convox/docker/
scp -P <ssh-port> -i <ci-key> scripts/migrate-portal-volumes.sh convox@<host>:/opt/convox/scripts/
ssh -p <ssh-port> -i <ci-key> convox@<host> "bash /opt/convox/scripts/migrate-portal-volumes.sh <staging|production>"
```

### Verification after manual sync

```bash
# On the CT
cd /opt/convox/docker
docker compose --env-file .env.production -f docker-compose.prod.yml ps
curl -sS https://app.convocx.com/api/health
```

## Troubleshooting

### Backend crash-loop after a wave deploy (`Restarting (1)`, `/api/*` 502)

**Symptom:** Frontend serves the SPA fine, but every `/api/*` path returns 502
from nginx (Traefik drops the backend router when the container is not
running). `docker compose ps` shows `convox-backend` as `Restarting (1)`.

**The deploy script's health checks are a false negative:** `deploy-convocx.sh`
runs `curl http://localhost:3001/api/health` inside the **webhook container**,
which is not the backend. Ignore `Backend health check: FAILED` in deploy logs;
read `docker compose ps` instead.

**Root cause (CON-848, 2026-09-22):** `migrate.js` runs on container start
(`AUTO_MIGRATE=1`). A non-idempotent migration fails → `set -e` exits the
entrypoint → Docker restarts forever. Specifically `011_portal_rename.sql`
failed with `42701 column "portal_inbox_id" already exists` on DBs that were
provisioned pre-rename (both `chatwoot_inbox_id` and `portal_inbox_id` present
on `channels`).

**Diagnose:**
```bash
ssh -p <port> -i <ci-key> convox@<host>
docker logs convox-backend --tail 80   # shows the failing migration
docker exec -it convox-postgres psql -U convox -d convox \
  -c "SELECT name FROM _migrations ORDER BY name"
```

**Fix pattern:** make the migration handle every historical DB shape. See
`convox/backend/src/db/migrations/011_portal_rename.sql` for the both-columns
branch (carry legacy value into canonical column, drop the stale one).

## Monitoring

- **n8n**: Check execution history for failed runs
- **Mautic**: Monitor webhook delivery logs
- **Tracardi**: Check event stream for `lead_captured` and `lead_scored` events
- **Frappe CRM**: Verify leads are being created with correct data

## Environment Variables Reference

| Variable | Description | Required |
|---|---|---|
| `MAUTIC_API_URL` | Mautic instance base URL | Yes |
| `MAUTIC_API_USER` | Mautic API username | Yes |
| `MAUTIC_API_PASS` | Mautic API password | Yes |
| `N8N_WEBHOOK_URL` | n8n webhook URL for lead processing | Yes |
| `TRACARDI_API_URL` | Tracardi API base URL | Yes |
| `TRACARDI_FORM_TOKEN` | Auth token for form event source | Yes |
| `TRACARDI_N8N_TOKEN` | Auth token for n8n event source | Yes |
| `FRAPPE_API_URL` | Frappe site base URL | Yes |
| `FRAPPE_API_KEY` | Frappe CRM API key | Yes |
| `FRAPPE_API_SECRET` | Frappe CRM API secret | Yes |
| `SALES_EMAIL` | Email address for hot lead alerts | Yes |
| `MAILER_FROM` | From address for email notifications | Yes |
| `AGENCY_WEBSITE` | Agency website URL | No |
