# Public launch checklist

Use this checklist for a ConvoCX public/enterprise launch. Items marked
**(blocker)** must be complete before announcing. Pair with
[DEPLOY.md](../DEPLOY.md), [PHONE_QA_AI_SETUP.md](./PHONE_QA_AI_SETUP.md) and
[WHATSAPP-CALLING.md](./WHATSAPP-CALLING.md).

## 1. Release & deployment

- [ ] Staging deploy from `develop` is green and smoke-tested.
- [ ] Release PR `develop → main` approved; production deploy completed via webhook.
- [ ] Post-deploy smoke checks pass: `/api/health/live`, `/api/health/ready`,
      login, inbox load, channel send, billing page.
- [ ] Rollback plan verified (previous SHA + `scripts/rollback-convocx.sh` or
      Actions → Build & Deploy → rollback).
- [ ] No open critical/high PRs pending; feature branches merged and deleted.
- [ ] Migrations applied in order on staging and production (through 065).
- [ ] **Deployment cadence documented** and team aware (staging on `develop`;
      production only via approved `main` release; weekly hygiene; monthly
      backup-restore drill).

## 2. Configuration & secrets **(blocker)**

- [ ] `.env` rendered from vault; no plaintext secrets in repo (`scripts/scan-secrets.sh`).
- [ ] `JWT_SECRET`, `ENCRYPTION_KEY`, Postgres/Redis passwords rotated and stored.
- [ ] Paid provider compliance checklist completed (`docs/PROVIDER_COMPLIANCE.md`); provider keys encrypted and smoke tests cleared.
- [ ] `DEPLOY_WEBHOOK_SECRET`, `GHCR_PAT`/read:packages configured.
- [ ] `TWILIO_ACCOUNT_SID` + `TWILIO_AUTH_TOKEN` set (outbound/transfer/signature validation).
- [ ] OpenAI key/credits configured (platform Services or workspace Integrations
      or `OPENAI_API_KEY`) for transcription/AI replies/summaries.
- [ ] SMTP/email sender configured with SPF/DKIM/DMARC; transactional email test passes.
- [ ] Paystack live keys + plan codes + webhook signing secret set; webhook test passes.
- [ ] Meta app: Business verification, Live mode, `whatsapp_business_messaging`,
      webhook subscribe; `whatsapp_business_calling` + WABA Calling enabled if
      selling WhatsApp voice.
- [ ] Instagram standalone/Advanced Access + live webhook verification done.
- [ ] RealtimeKit (website video calls) configured if in launch scope.
- [ ] OAuth providers (Google/Gmail, Meta, X, TikTok, etc.) configured in Services.

## 3. Security, privacy & compliance **(blocker)**

- [ ] RBAC review: Admins vs Agents vs QA Reviewers; least privilege verified.
- [ ] QA Reviewer role seeded; agent QA view limited to score + note.
- [ ] RLS enabled on phone/QA/AI tables (migration 055) and checked on staging.
- [ ] Call recording playback audit log verified; retention policy agreed
      (default 365 days) and purge job scheduled.
- [ ] Data export/erasure paths tested (contact delete, workspace delete, CSV export).
- [ ] Public pages exist and are linked: `/pricing`, `/privacy`, `/terms`,
      `/blog/introducing-convocx`, `robots.txt`, `sitemap.xml`, `llms.txt`.
- [ ] Dependency audit reviewed (backend critical blocking; high advisories tracked).
- [ ] Backups: nightly dump verified, offsite copy configured, restore drill
      executed within last 30 days (`docs`/QA_STATUS).
- [ ] Rate limiting active on auth/register/global routes; HTTPS-only webhooks.

## 4. Product, UI & QA

- [ ] **Mobile UI overhaul** verified at 390×844 and 768px: shell top bar, mobile
      drawer, bottom tabs, inbox queue/thread, contacts, phone, AI hub,
      notifications, modals bottom sheets; no horizontal overflow.
- [ ] Phone & QA dashboard: ongoing calls panel shows inbound + outbound with
      automatic contact/company/history/tasks/memories/records context.
- [ ] Call Log detail has no QA review form; QA Reviews tab handles scoring;
      My QA tab shows score + note only for agents.
- [ ] AI hub tabs: Assistant, Brand Voice, Memories, Usage all load and save.
- [ ] Add channel lists WhatsApp and Phone / Voice; WhatsApp unconfigured note is honest.
- [ ] Inbox core flows: receive/reply, assignments, labels, notes, attachments,
      templates, canned responses, AI suggest/summarise, widget.
- [ ] CRM: contacts, companies, lifecycle, tasks, timeline, bulk actions, CSV.
- [ ] Billing: upgrade/downgrade, Paystack checkout, invoices, plan limits.
- [ ] Accessibility pass: keyboard navigation, focus states, labels on inputs,
      color contrast; no console errors during smoke run.
- [ ] E2E/unit/CI green on the release commit.

## 5. Monitoring & operations

- [ ] Prometheus metrics scraping; Grafana dashboards green for API, DB, Redis.
- [ ] Alerts routed (email/Slack/Telegram); test alert received.
- [ ] Error/latency watch during first 48 hours after launch; on-call owner named.
- [ ] Disk/image hygiene cron installed (`scripts/docker-hygiene.sh`).
- [ ] Support runbook: `support@bluespace.ng`, Help Centre guides updated
      (Phone/QA/AI setup, WhatsApp, invites, billing).
- [ ] Status/incident comms channel agreed.

## 6. Launch communications

- [ ] Marketing site and app links verified (`https://app.convocx.com`, `https://convocx.com`).
- [ ] Launch post/social/email assets scheduled (see marketing brief).
- [ ] Directory submissions tracker ready (pricing/privacy/terms URLs live).
- [ ] Analytics/events firing (signup, channel connect, first reply, upgrade).
- [ ] Rollback/comm plan if launch traffic causes incident.
