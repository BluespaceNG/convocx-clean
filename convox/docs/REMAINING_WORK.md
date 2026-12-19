# Remaining work (current state)

Updated 2026-12-19. This replaces the stale checkboxes in older audit docs as
the quick source of truth. Recent production includes Growth email cleanup,
registry deep links, Hunter.io + Listclean optional provider settings, and the
batch below.

## Shipped in this batch

- **Automatic bounce suppression** (migration `064_outreach_bounce_tracking.sql`):
  - Inbound delivery failure notifications (`mailer-daemon`/postmaster or clear
    bounce subjects with DSN/body markers) are parsed for failed recipient,
    hard/soft classification and reason.
  - Hard bounce: lead status becomes `bounced`, email marked invalid, remaining
    drafts skipped, address added to the workspace suppression list with source
    `inbound_bounce`, activity `bounce.hard` logged. Scheduling/sending/research
    guards reject bounced leads.
  - Soft bounce: logged as `bounce.soft` with `bounce_type='soft'` and note; no
    suppression and no sequence stop. Repeated hard bounce notifications are
    idempotent.
  - Growth UI: Bounced status label/tone, Bounced filter, lead dialog notice,
    suppression reason option `Hard bounce`.
- **Deliverability analytics**: Growth Insights adds pipeline bounce counts/rate,
  safety card hard/soft bounce stats, per-campaign deliverability table
  (reached/replied/bounced/bounce rate), step table Bounced column, and recent
  bounces list. Pipeline queries include bounced leads in contacted totals.
- **API token rotation and expiry** (migration `065_api_tokens_rotation_expiry.sql`):
  - Optional expiry (30/90/365 days or none) on create; expired tokens rejected
    by the auth middleware; list shows expiry/expired state.
  - `POST /api/account/tokens/:id/rotate` revokes the old token and issues a new
    one once, preserving its original lifetime window; `rotated_from` recorded.
  - API page adds expiry selector, Rotate action, and expiry display.
- **Compliance/remaining-work docs**: `docs/PROVIDER_COMPLIANCE.md` records the
  provider DPA/BYO checklist; this file is the updated remaining-work view.

## Still open

### A. Launch blockers and configuration
- Real provider keys and live smoke tests: OpenAI, Twilio/RealtimeKit, Meta
  verification/credentials, Hunter.io, Listclean, Companies House.
- VAPID keys for browser push (if push is in launch scope).
- Move `inbox.allpost.co` from the staging stack to production and retest
  AllPost SSO plus shared billing.
- Remove/disable production test super-admin `qa.super@bluespace.ng`; rotate
  test credentials and clean staging test leads/keys.
- Confirm SPF/DKIM/DMARC and reply routing for connected sending domains.
- Provider compliance items in `docs/PROVIDER_COMPLIANCE.md` (especially
  Listclean BYO-key/embedded-use approval and DPAs).
- Production DNS/host smoke test, backup restore drill, monitoring alert test.

### B. Growth
- Multi-mailbox rotation and warm-up per campaign (currently one campaign
  `channel_id`; sending through one connected mailbox).
- Sequence/subject A/B tests.
- Lead discovery sources beyond pasted domains/CSV/Inbox contacts.
- Optional bulk list cleaning through Listclean (single explicit mailbox
  checks work; bulk upload/batch flow is not exposed in Growth).
- Deeper deliverability analytics: time-window trends, mailbox/provider
  dimensions, soft-bounce rechecks or provider-webhook bounce ingestion.
- Soft bounces are logged only; no automatic retry or threshold-based pause.

### C. Platform / admin polish
- Expand backend RBAC permission enforcement beyond channels/API token writes:
  audit team, billing, settings and webhook write routes and apply the existing
  permission catalog consistently; keep tests for legacy tokens.
- Add password-confirmation gate for sensitive token/security mutations.
- Webhooks: send-test button and last-delivery status dot on the list if still
  wanted (deliveries tabs/detail/resend already exist).
- Optional thread folding for long answered inbox threads.
- Any remaining enterprise bulk-select/delete polish and provider subprocessor
  disclosure pages.

### D. Suggested next order
1. Live provider/credential setup and compliance sign-off (section A).
2. Multi-mailbox rotation/warm-up, then A/B tests (section B).
3. Remaining RBAC enforcement and security polish (section C).
