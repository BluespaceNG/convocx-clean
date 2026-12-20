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
- **A/B Email 1 subject tests** (migration `067_campaign_ab_tests.sql`):
  - Campaign schedule dialog enables A/B testing, sets the variant B Email 1
    subject and split percentage. Leads get a stable variant from a SHA-256
    hash of their id; variant B drafts use the alternate subject and keep the
    base subject in `ab_subject_a`.
  - Changing/disabling the test updates unedited Email 1 drafts only and
    restores variant A subjects; human-edited drafts are never overwritten.
  - Growth Insights adds an A/B results table by variant (leads, sent, replies,
    reply rate, bounces, bounce rate).
- **Free OpenStreetMap lead discovery**:
  - Import dialog adds a Discover local businesses tab: keyword/business type,
    location, radius; calls `POST /api/outreach/discover` (Nominatim geocode +
    Overpass public business data with website/email), shows selectable
    candidates with attribution, then imports/researches through the existing
    Growth pipeline. No API key or scraping of restricted directories.
- **Bulk Listclean cleaning**:
  - Playbook Listclean card adds Clean unsent leads (up to 10 credits per
    click): `POST /api/outreach/providers/listclean/clean-leads` cleans up to
    10 unverified/unknown unsent leads using the workspace's Listclean credits,
    updates email status/notes, skips local-invalid emails without spending
    credits, and logs one `provider.listclean_cleaned` activity.
- **Browser push verification**: VAPID keys were already present on staging
  and production; `/api/push/vapid-public-key` returns the public key on both
  hosts and backend containers have both keys loaded. No further key setup is
  needed.
- **A/B Email 1 body variant + winner apply** (migration
  `068_campaign_ab_body_winner.sql`): campaigns gain optional `ab_body_b` and
  `ab_winner`. Variant B can render a body template with personalization
  placeholders for new drafts. Insights now groups A/B results by campaign,
  suggests a winner only after at least 10 sends per variant, and exposes
  Apply winner (POST `/api/outreach/campaigns/:id/ab-winner`); applying sets
  the winner for future leads without relabeling historical A/B results.
- **Deeper deliverability analytics**: Insights adds 7d/30d sent windows,
  30d replies/bounces and rates, plus a per-mailbox table (sent 7d/30d,
  replies, reply rate, bounce rate).
- **Google Places discovery provider (optional)**: `/api/outreach/discover`
  accepts `provider: 'osm' | 'google_places'`; `GET
  /api/outreach/discover/providers` reports server configuration; Google uses
  `GOOGLE_PLACES_API_KEY` (server env) with the Places API (New) and requires a
  website on each result. OpenStreetMap remains the free default.
- **A/B follow-up variants + automatic winner** (migration 069):
  campaigns gain variant B overrides for Follow-up 1 and Follow-up 2
  subject/body, plus `ab_auto_winner` (default true). Draft generation applies
  variant B follow-up overrides for new drafts. A 5-minute background worker
  calls `processAutoAbWinners` and applies the statistically leading variant
  for future leads once each variant has >=10 sends when the campaign opts in;
  historical A/B labels remain intact.
- **Large async Listclean batch cleaning** (migration 069
  `outreach_provider_jobs`): `POST /api/outreach/providers/listclean/batch-clean`
  creates a background job for up to 3,000 unsent unverified/unknown leads
  through Listclean's batch endpoint (`/verify/email/batch/`), stores the
  external list id and lead/email mapping, polls list status and clean/dirty/
  unknown download results via `GET /api/outreach/providers/listclean/jobs/:id`
  (plus a 30-second background worker), updates lead email statuses and logs
  one batch activity. Listclean card adds a Background batch clean button with
  inline status polling.
- **Workspace-configurable discovery providers**: Growth Playbook adds a
  Discovery providers card where workspace admins save encrypted keys for
  Google Places, Foursquare Places, Apollo.io, Brave Search, and Companies
  House. `GET/PUT /api/outreach/discover/providers` expose availability and
  source (workspace vs server fallback); server env keys are optional super
  admin fallbacks. Discovery service implements all providers; Companies
  House returns registered companies without inventing websites; Brave filters
  directory/social hosts. Companies House workspace key also works for the
  registry deep-search lookup. Docs/env examples updated.
- **Platform fallback keys, plan gating & usage metering** (migration 070):
  - Super admin Admin Console adds Discovery providers (platform fallback)
    card backed by encrypted `platform_settings` key
    `discovery.platform_providers`; env keys remain last-resort fallback.
  - Workspace key always wins, then platform key, then env key. Platform/env
    fallback requires the `managed_discovery` plan feature (included by
    default on Growth/Business/Unlimited, not Starter) and is metered per
    workspace per month in `discovery_usage`; default caps are Growth 100,
    Business 500, Unlimited unlimited, with optional per-workspace override
    `discoverySearches`. Over-quota or unentitled fallback calls return
    `DISCOVERY_QUOTA_EXCEEDED` / `MANAGED_DISCOVERY_NOT_INCLUDED`. Workspace
    keys bypass platform quota.
  - Growth discovery card shows platform fallback usage (`used / limit searches
    this month`) or plan exclusion; managed fallback searches write an audit
    log entry `growth.discovery_managed_search`; all searches are recorded in
    `discovery_usage` with source workspace/platform/server.
- **Soft-bounce escalation + deliverability trends/domains** (migration 071):
  - Leads track `soft_bounce_count`, `last_soft_bounce_at`, and
    `bounce_paused_at`. A third soft bounce within 14 days pauses the sequence
    (remaining drafts skipped, send/research blocked with
    `OUTREACH_LEAD_PAUSED`, email marked unknown, activity
    `bounce.soft_paused`) without adding a permanent suppression. Editing the
    contact email resets soft/hard bounce state and paused/bounced status.
  - Insights deliverability adds 14-day daily sent/replied/bounced trends and
    top recipient domains with reached/replied/bounce/reply rates; UI adds
    compact tables in the deliverability card.

## Still open

### A. Launch blockers and configuration
- Real provider keys and live smoke tests: OpenAI, Twilio/RealtimeKit, Meta
  verification/credentials, Hunter.io, Listclean, Companies House.
- Browser push VAPID keys are configured on staging and production and the
  public-key endpoint responds; device-level push delivery still needs a real
  subscribed browser test.
- Move `inbox.allpost.co` from the staging stack to production and retest
  AllPost SSO plus shared billing.
- Remove/disable production test super-admin `qa.super@bluespace.ng`; rotate
  test credentials and clean staging test leads/keys.
- Confirm SPF/DKIM/DMARC and reply routing for connected sending domains.
- Provider compliance items in `docs/PROVIDER_COMPLIANCE.md` (especially
  Listclean BYO-key/embedded-use approval and DPAs).
- Production DNS/host smoke test, backup restore drill, monitoring alert test.

### B. Growth
- A/B tests now cover Email 1 subject+body and Follow-up 1/2 overrides with
  automatic winner application after the minimum sample when enabled.
- Lead discovery supports OpenStreetMap (free), Google Places, Foursquare,
  Apollo.io, Brave Search and Companies House. Workspace admins can add their
  own encrypted keys in Growth Playbook; super admin can add platform fallback
  keys with metered `managed_discovery` access. Live provider tests need real
  keys. Any further niche directories or LinkedIn saved-lead import would need
  a provider decision.
- Listclean supports explicit-click 10-lead cleaning and background async
  batches up to 3,000 leads. Native Listclean CSV upload chunks are not
  exposed because Growth leads are sent via the JSON batch API.
- Deeper deliverability analytics now cover 14-day daily trends, 7d/30d
  windows, mailbox and recipient-domain dimensions. Provider-webhook bounce
  ingestion and manual soft-bounce retry controls remain optional.
- Soft bounces pause after 3 in 14 days; there is no timed auto-retry (email
  update resets the pause by design).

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
