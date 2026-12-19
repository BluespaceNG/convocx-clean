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
- **Multi-mailbox rotation and warm-up** (migration
  `066_outreach_mailbox_rotation_warmup.sql`):
  - Campaign schedule dialog lists every connected email mailbox with selection
    and per-mailbox warm-up controls (start, step/day, max), plus sent/24h and
    current effective cap. GET/PUT
    `/api/outreach/campaigns/:id/mailboxes` manage the settings and log
    `campaign.mailboxes_updated`.
  - First-touch sends rotate across selected mailboxes by fewest sends in the
    last 24h, then oldest last send. Mailboxes over their warm-up cap are
    skipped; when all are capped sending returns 429
    `OUTREACH_MAILBOX_WARMUP_CAP`. Follow-ups stay on the originating thread
    mailbox. Drafts record the sending `channel_id`. Existing single-mailbox
    campaigns are backfilled.
- **RBAC enforcement and token password confirmation**:
  - Team, billing checkout/cancel, workspace settings writes and outgoing
    webhook mutations now accept workspace admins or the matching RBAC
    permission (`team.manage`, `billing.manage`, `settings.manage`,
    `api.manage`), while legacy role-less tokens retain old behavior.
  - API token create/rotate/revoke require the signed-in user's current
    password (`PASSWORD_CONFIRMATION_REQUIRED` / `PASSWORD_CONFIRMATION_FAILED`);
    the API page has a confirm-password field and does not persist it.
- **Webhooks send-test and last-delivery status**:
  - `POST /api/webhooks-out/:id/test` sends a signed test payload immediately,
    records the attempt in `webhook_deliveries`, and returns the result.
  - Webhook list includes `lastDelivery`, rendered as a status dot with tooltip
    plus a Send test action on the Webhooks page.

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
- Sequence/subject A/B tests.
- Lead discovery sources beyond pasted domains/CSV/Inbox contacts.
- Optional bulk list cleaning through Listclean (single explicit mailbox
  checks work; bulk upload/batch flow is not exposed in Growth).
- Deeper deliverability analytics: time-window trends, mailbox/provider
  dimensions, soft-bounce rechecks or provider-webhook bounce ingestion.
- Soft bounces are logged only; no automatic retry or threshold-based pause.

### C. Platform / admin polish
- Audit remaining write routes outside team/billing/settings/channels/API
  tokens/webhooks for consistent RBAC permission use where custom roles matter.
- Optional thread folding for long answered inbox threads.
- Any remaining enterprise bulk-select/delete polish and provider subprocessor
  disclosure pages.

### D. Suggested next order
1. Live provider/credential setup and compliance sign-off (section A).
2. A/B subject/sequence tests, then lead discovery sources and bulk Listclean
   cleaning (section B).
3. Optional thread-folding/enterprise polish (section C).
