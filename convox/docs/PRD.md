# ConvoCX × Allpost — Master PRD (Phased: Bundle First)

**Status:** Draft for review · **Owner:** Product (CEO) · **Tracks:** CON (ConvoCX), ALL (Allpost/Mixpost)
**Decisions locked:** bundle-first phased rollout · combined billing · harden-then-build · repair staging · Allpost brand inheritance.
Companion: `../MASTER-PLAN.md` (program plan, phases, runbooks).

---

## 1. Background

ConvoCX was rebuilt as a **native multi-channel inbox** (no third-party inbox
engine): Node.js + TypeScript Express API, React + Vite inbox UI, Postgres
(RLS, workspace-scoped) + Redis (pub/sub, realtime fan-out). A legal
clean-room pass (PR #51, Dec 2026) removed all external provider code,
containers, images, webhooks, docs, and CI references; the violet standalone
identity is preserved untouched in `convox/frontend/src/brand-archive/convocx/`
for a future standalone launch.

The live UI inherits the **Allpost brand system** (Mixpost `app_color=custom`
live theme): primary green `#1db954`, success `#00714a`, info `#255999`,
warning `#cc893d`, danger `#a33131`, Inter, sharp radii (`--radius-md: 6px`).
Single source of truth: `convox/frontend/src/design-tokens.css`
(plus the 1:1 Astryx mirror).

## 2. Vision & Phasing

* **Phase 3 (this PRD): BUNDLE.** Inbox lives at `inbox.allpost.co` as the
  second half of Allpost next to Mixpost (`app.allpost.co`). One login, one
  bill, one brand. `convocx.com` redirects to the inbox.
* **Phase 4 (later, out of scope): STANDALONE.** `convocx.com` becomes its own
  signup/login/billing with a Solo plan. Code already supports it: native
  adapters, dual-entitlement check design, archived standalone brand.

## 3. Users & Personas

| Persona | Needs |
|---|---|
| SMB owner (Nigeria-first, global-ready) | One login; schedule posts; reply to every DM/email from one inbox |
| Agency operator | Workspaces per client; team roles; no per-seat pricing shock |
| Agent (member/viewer) | Fast triage queue, assignment, canned replies, read/star/archive |

## 4. Scope — Phase 3 Bundle (MUST)

### B-1 Identity & SSO
* B-1.1 Central login (Allpost as IdP); silent SSO into `inbox.allpost.co`
  (shared `.allpost.co` sessionHttpOnly cookies, JWT).
* B-1.2 Workspaces map 1:1 to Mixpost workspaces (same `account_id`,
  `workspace_id`, RLS policies). Roles: admin / member / viewer (+ agent
  semantics already in RBAC).
* B-1.3 One nav: Social (Mixpost) + Inbox (ConvoCX) in the shared left sidebar,
  shared header/brand (placement per OQ-3 resolved 2026-12-07).

### B-2 Connections (no double-connect)
* B-2.1 Inbox **borrows** Allpost's social OAuth tokens via internal API
  (token vault stays in Allpost; inbox never stores raw provider secrets).
* B-2.2 Channels settings surface shows `Connected via Allpost` with a
  `Manage in Allpost` deep link (return URL preserved).
* B-2.3 Standalone-mode channels (own OAuth: WhatsApp Embedded Signup, Gmail
  OAuth, Meta OAuth, Telegram/TikTok/SMS keys, web widget) keep working for
  future Solo users; code paths already native.

### B-3 Messaging (already built, bundle to expose)
* B-3.1 Unified queue: list/filter (search, channel, status, assignee, starred,
  archived, dates), conversation view, messages, send, toggle status,
  archive/star, mark-read — all native, never 500 on malformed input
  (text-cast UUID compares; 404/422 semantics).
* B-3.2 Realtime: Redis pub/sub → WebSocket; provider webhooks per channel
  (Meta/WhatsApp/Telegram/TikTok) with HMAC verification; legacy provider
  path returns `410 PROVIDER_REMOVED`.
* B-3.3 Outbound: email via Gmail API/owned sending, WhatsApp via Cloud API
  (24h window + templates enforced), other channels via native adapters.

### B-4 Billing (combined, Paystack)
* B-4.1 Single Paystack customer per workspace; **Allpost Pro = Social + Inbox**.
  Inbox checks Allpost entitlement; it never charges directly.
* B-4.2 Plan limits already in code (channels, users, conversations/day) are
  enforced and surfaced with upgrade prompts.
* B-4.3 Solo product/price exists in Paystack as dormant (for Phase 4); no UI.

### B-5 Brand & UX
* B-5.1 Allpost token system is the only live theme (this file's §1 source).
* B-5.2 Inbox IA mirrors Mixpost patterns (list → thread → composer), sharp
  radii, Inter, green primary; channel avatars keep platform colors.
* B-5.3 Dark mode functional parity (follows Mixpost dark appearance).

### B-6 Trust & Compliance (shipped, keep green)
* JWT httpOnly cookies, zod validation on all inputs, encrypted credentials
  at rest, RLS on hot tables, consent banner + logging, erasure flow,
  no plaintext secrets (CI secret-scan enforced).

## 5. Feature Catalog (user-facing)

Status tags: **[Shipped]** live in prod · **[Phase 3]** to build for bundle launch · **[Phase 4]** standalone only. Each item maps to §4 scope.

### Inbox (core)
| # | Feature | Status | Maps to |
|---|---------|--------|---------|
| F-01 | Unified three-pane inbox (queue, thread, composer) | Shipped | B-3.1 |
| F-02 | Filters: search, channel, status, assignee, starred, archived, date range | Shipped | B-3.1 |
| F-03 | Send/receive per channel, incl. attachments | Shipped | B-3.1 |
| F-04 | Archive/star, mark read, priorities, assignment | Shipped | B-3.1 |
| F-05 | Realtime delivery over WebSocket | Shipped | B-3.2 |
| F-06 | Canned responses + WhatsApp templates (incl. 24h-window rules) | Shipped | B-3.1 |
| F-07 | Labels and internal notes | Shipped | B-3.1 |
| F-08 | Widget pre-chat form + greeting | Shipped | B-2.3 |

### Channels
| # | Feature | Status | Maps to |
|---|---------|--------|---------|
| F-09 | WhatsApp Cloud API via Embedded Signup (+ manual credentials) | Shipped | B-2.3 |
| F-10 | Messenger + Instagram via Meta OAuth (+ manual page token) | Shipped (OAuth live after Meta verification) | B-2.3 |
| F-11 | Gmail OAuth + generic IMAP/SMTP | Shipped | B-2.3 |
| F-12 | Telegram bot channels | Shipped | B-2.3 |
| F-13 | TikTok (manual credentials today → native send in Phase 3) | Phase 3 (was Partial; OQ-1 resolved 2026-12-07: include) | B-2.3, B-3.2 |
| F-14 | SMS/Voice via Twilio | Shipped | B-2.3 |
| F-15 | Website live-chat widget | Shipped | B-2.3 |
| F-16 | Channel health status + one-click reconnect | Shipped | B-2.3 |
| F-17 | Borrow Allpost social connections (no double-connect) | Phase 3 | B-2.1, B-2.2 |

### Team & Workspaces
| # | Feature | Status | Maps to |
|---|---------|--------|---------|
| F-18 | Workspaces per brand/client, RLS-isolated | Shipped | B-1.2 |
| F-19 | Roles (admin/member/viewer) + invites | Shipped | B-1.2 |
| F-20 | Shared Allpost nav (Social + Inbox) | Phase 3 | B-1.3 |
| F-21 | Single sign-on across `*.allpost.co` | Phase 3 | B-1.1 |

### Billing & Plans
| # | Feature | Status | Maps to |
|---|---------|--------|---------|
| F-22 | Plans, trials, Paystack checkout, entitlements, usage limits | Shipped | B-4.2 |
| F-23 | Pro includes Inbox (combined bill) | Phase 3 | B-4.1 |
| F-24 | Solo plan + standalone checkout | Phase 4 | §6 |

### Trust & Platform
| # | Feature | Status | Maps to |
|---|---------|--------|---------|
| F-25 | Cookie consent + privacy/terms + erasure flow | Shipped | B-6 |
| F-26 | Allpost brand theme + dark mode | Shipped (re-skin) | B-5 |

## 6. Out of Scope (Phase 4 hooks preserved, not built)
* Standalone signup/login/billing UI; Solo pricing page.
* Second Meta app + separate webhook endpoints (architecture decided, §2).
* Column DROP (`portal_inbox_id`): scheduled post-stability, tracked separately.
* Note: TikTok native send was previously listed here; per OQ-1 resolved
  2026-12-07 it is now Phase 3 scope (F-13). Manual creds remain the interim path.

## 7. Non-Functional Requirements
* NFR-1 Availability: single-CT prod today; health (`/live`, `/ready`, full)
  green; 72h error-budget watch before each phase gate.
* NFR-2 Data: nightly Postgres dumps (verified by monthly restore-to-staging);
  no shared DBs between apps — bridge APIs only.
* NFR-3 Security: `npm audit --audit-level=critical` clean both workspaces;
  scoped tokens (90-day rotation); deploy keys per repo with write-only-where-needed.
* NFR-4 Observability: Grafana dashboards (5xx, health, Redis mem, PG disk);
  alert channel Telegram per OQ-2 resolved 2026-12-07 (CON-495).
* NFR-5 Legal: zero third-party inbox code/images/webhooks in tree, images,
  or running stack (verified by grep + image/volume audit each release).

## 8. Rollout
1. **M0 Harden** — prod 72h watch, backup-restore drill, alert channel live.
2. **M1 Staging repair** — auto-deploy from `main`, seeded demo workspace,
   green e2e (93 Playwright) on every push.
3. **M2 Bundle wiring** — subdomains + SSO + connections reuse + entitlement
   check behind a workspace flag; dogfood on one real workspace.
4. **M3 Meta activation** — Business verification → owned-app OAuth live
   (WhatsApp → Messenger/Instagram); staging round-trip proofs (CON-847 pattern).
5. **M4 Launch bundle** — Pro includes Inbox; landing/docs updated; `convocx.com`
   redirects; announce.
6. **M5 Clean-repo cutover** — infra deploys from `convocx-clean`; old repo
   archived; old GHCR packages deleted.

## 9. Acceptance Criteria (Phase 3 done)
* [ ] New user connects a Facebook Page once in Allpost → page appears in
      inbox with no second login (B-2.1, B-2.2).
* [ ] Scheduled Mixpost post publishes; inbound DM arrives; agent replies
      from inbox; single invoice shows Pro (B-3, B-4).
* [ ] Malformed filter/id inputs return 200+[] / 404 / 422 — zero 500s (B-3.1).
* [ ] `npm audit` critical-clean, secret-scan green, e2e 93/93 on `main` (B-6).
* [ ] Brand audit: no violet/teal/rounded legacy values in live UI (B-5).

## 10. Risks & Mitigations
* **Meta verification drags** → ship bundle with manual-token + Gmail/WhatsApp
  first; Meta OAuth flips on without code change (already built).
* **Single-CT prod** → backups + rollback rehearsal (M0); multi-CT later.
* **Staging drift recurrence** → Phase-2 auto-deploy + seeded data; no hand-built
  images rule.
* **Legal regression** → NFR-5 audit each release; clean repo is the only origin.

## 11. Open Questions — Resolved 2026-12-07
* OQ-1 TikTok native send: **include in Phase 3** (was deferred; now F-13 Phase 3).
* OQ-2 Alert channel: **Telegram** (CON-495).
* OQ-3 Inbox button placement in Mixpost nav: **left sidebar** (B-1.3, F-20).

## Inbox unread counts and calendar availability (2026-12-18)

- **Unread** counts are per inbound customer message that has not been read (`messages.read_at IS NULL` and newer than the conversation's `last_read_at`). Opening a conversation calls `POST /api/conversations/:id/read`, marks its inbound messages read and clears the row badge. The Inbox sidebar badge now shows the account-wide total unread inbound message count from `GET /api/conversations/unread-count`, updated live when conversations are read or new inbound messages arrive. Outbound messages and private notes never count as unread.
- **Book meeting / reschedule** uses `GET /api/outreach/booking-availability` to show the agent's open slots, scheduled meetings and blocks. Manual booking and rescheduling enforce the same block/overlap/working-hours checks; a conflict returns the existing meeting so the UI offers to reschedule it instead of creating a duplicate.

## Booking dialog scope, business email discovery and LinkedIn assist

- Book meeting availability is scoped to the current agent and, for listed reschedule actions, only the same customer's existing meeting. Full calendar days show non-working days and leave/calendar blocks. Existing same-agent meetings for the same customer force reschedule flow; other agents' meetings never appear in the agent's calendar.
- Business email discovery checks text/mailto, Cloudflare-obfuscated emails and JSON-LD, prioritised contact/about pages and common contact paths. Leads show sending address and discovered emails; single-lead approval requires a valid email.
- Website research captures company LinkedIn URLs and the lead dialog provides manual LinkedIn company/search links. Automated LinkedIn DMs are not supported.

## Decision-maker discovery, verification, LinkedIn touches and registry links (2026-12-19)

- Public research crawls contact and leadership/team pages, extracts named decision makers with roles, and surfaces per-person LinkedIn search links.
- Email verification checks syntax, disposables, role inboxes and DNS MX; leads show verified/role/invalid/not verified status. Approval and send gate invalid addresses.
- Manual LinkedIn touch logging records activities and optional CRM follow-up tasks. No automated LinkedIn sending.
- Registry helper links open public CAC, Companies House, OpenCorporates and SEC EDGAR searches; certified documents may carry fees.

## Email cleanup, registry deep search and paid provider settings (2026-12-19)

- Research email extraction excludes testimonial sections, placeholders, malformed/concatenated addresses and free consumer inboxes; lead UI sanitizes legacy stored research emails.
- Registry deep search uses optional free Companies House API (`COMPANIES_HOUSE_API_KEY`) for company/officer results, with official CAC/OpenCorporates/SEC links as fallback.
- Paid enrichment provider settings (Hunter.io) live in Growth Playbook, keys encrypted at rest and only searched on explicit user click with per-workspace plan credits.

### Free inboxes kept + optional paid mailbox-level check (follow-up)

- Free consumer inboxes (Gmail, Yahoo, Outlook, iCloud, Proton and similar) are no longer dropped from website research or legacy research display. Many genuine small businesses and prospects buying custom email services publish a free address, so they stay as valid contact candidates after company-domain emails and are labelled "free inbox" in the lead dialog. Placeholder, malformed, testimonial/review and disposable addresses are still excluded. Verification shows free inbox status without blocking approval or sending.
- Free verification still checks syntax, placeholders, disposable domains, role inboxes and DNS MX only. It does not probe the specific mailbox.
- Optional paid mailbox-level check: `POST /api/outreach/leads/:id/verify-mailbox` uses the workspace's own Hunter.io Email Verifier API key and credits, only on explicit click. It maps deliverable, undeliverable/bounce, catch-all/risky and free-inbox results into the lead email status/note (invalid blocks approval/sending; catch-all stays unknown/risky) and logs an `email.mailbox_verified` activity. Locally invalid or missing emails are rejected before spending provider credits. Direct SMTP probing from ConvoCX servers is intentionally not used because it risks IP reputation and gives unreliable catch-all results.

### Optional Listclean mailbox verification provider

- Workspace admins can connect and enable Listclean (`listclean` in the encrypted `growth_providers` setting) alongside or instead of Hunter.io. Provider status returns both independently; keys are encrypted with `ENCRYPTION_KEY`, masked to the last four characters, and removable without affecting the other provider.
- `POST /api/outreach/leads/:id/verify-mailbox` accepts an optional `provider` (`hunter` or `listclean`). When omitted it uses the only enabled provider, preferring Hunter.io if both are enabled. Listclean calls `GET https://api.listclean.xyz/v1/verify/email/{email}` with the workspace's own key in `X-Auth-Token`. Clean maps to valid/role_based, dirty/disposable/no-MX maps to invalid (blocks approval/sending), unknown/error stays unknown/risky. Locally invalid or missing emails are rejected before spending provider credits. Activity log records `email.mailbox_verified` with the provider.
- Growth → Playbook has a separate Paid mailbox verification (Listclean) card with key input, enable toggle, save/remove, status pill, pricing link and cost notes. Lead dialog shows a provider selector when both providers are enabled, uses Listclean by default when both are enabled, and only exposes providers that are configured and enabled. Hunter remains the only contact-search provider.
- Listclean credits are pay as you go and never expire according to Listclean; ConvoCX adds no markup, stores no provider billing, and no calls run automatically. Workspaces can use one provider at a time or configure both and choose per check.

## Bounce suppression, deliverability analytics and API token rotation (2026-12-19)

- Migration `064_outreach_bounce_tracking.sql`: leads track `bounced_at`, `bounce_type`, `bounce_note`. Inbound DSN/mailer-daemon bounces are parsed; hard bounces set status `bounced`, invalidate email status, skip remaining drafts, add a workspace suppression and block sends/research/scheduling. Soft bounces are logged without suppression.
- Growth Insights extended with bounce rates, hard/soft bounce counts, per-campaign deliverability table, step-level bounces and recent bounces.
- Migration `065_api_tokens_rotation_expiry.sql`: API tokens support optional expiry (expired tokens rejected by auth middleware), token rotation endpoint that revokes the old token and returns the replacement once, and API page rotate/expiry controls.
- Current remaining work is tracked in `docs/REMAINING_WORK.md`; provider compliance checklist is `docs/PROVIDER_COMPLIANCE.md`.

## Mailbox rotation/warm-up, RBAC hardening, webhook test + password confirmation (2026-12-19)

- Migration `066_outreach_mailbox_rotation_warmup.sql`: `outreach_campaign_mailboxes` stores selected mailboxes plus warm-up start/step/max; drafts record sending `channel_id`. Campaign schedule dialog manages mailboxes/warm-up; sends rotate by fewest/oldest usage and skip capped mailboxes; follow-ups stay on the thread mailbox.
- RBAC permission checks added for team, billing, workspace settings and outgoing webhook mutations; API token create/rotate/revoke require current account password confirmation.
- Outgoing webhooks: list shows last-delivery status, `POST /:id/test` sends a signed test payload and records the delivery.
- Current remaining work: `docs/REMAINING_WORK.md`; provider compliance: `docs/PROVIDER_COMPLIANCE.md`.

## A/B subject tests, OpenStreetMap discovery & Listclean bulk cleaning (2026-12-19)

- Migration `067_campaign_ab_tests.sql`: campaigns store A/B toggle, variant B Email 1 subject and split percent; leads store stable A/B variant; drafts store base subject in `ab_subject_a`. Campaign schedule dialog configures the test; unedited Email 1 drafts update/restore safely; Insights shows results by variant.
- Import dialog adds free OpenStreetMap discovery (Nominatim + Overpass) with selectable candidates imported through the existing research pipeline (attribution ODbL).
- Listclean card adds explicit-click cleaning of up to 10 unsent unverified/unknown leads per run, updating email status and skipping local-invalid addresses without spending credits.
- Browser push VAPID keys verified present on staging and production.

## A/B body + winner apply, mailbox/time deliverability & Google Places discovery (2026-12-19)

- Migration `068_campaign_ab_body_winner.sql`: optional variant B Email 1 body template and campaign `ab_winner`. New drafts render variant B body with personalization placeholders; Insights shows per-campaign A/B results, suggests a winner after 10 sends/variant, and can apply it to future leads without changing historical labels. POST `/api/outreach/campaigns/:id/ab-winner`.
- Deliverability analytics adds 7d/30d windows and per-mailbox 30d sent/reply/bounce table.
- Optional Google Places discovery provider via server `GOOGLE_PLACES_API_KEY`, alongside free OpenStreetMap default.

## A/B follow-up variants, automatic winners & async Listclean batches (2026-12-19)

- Migration `069_ab_auto_followup_listclean_jobs.sql`: campaign variant B Follow-up 1/2 subject/body overrides and `ab_auto_winner`; `outreach_provider_jobs` for background provider jobs. New drafts apply follow-up overrides; a 5-minute worker applies leading variant winners for future leads when auto-winner is enabled.
- Async Listclean batch clean: up to 3,000 unsent leads via batch endpoint, status polling/download results through `/providers/listclean/jobs/:id`, background worker and UI status polling; single-click 10-lead cleaning remains.

## Workspace-keyed discovery providers: Foursquare, Apollo, Brave & Companies House (2026-12-20)

- `growth_discovery_providers` workspace setting stores encrypted provider keys and enable flags; workspace admins configure them in Growth → Playbook. Server env keys (`GOOGLE_PLACES_API_KEY`, `FOURSQUARE_API_KEY`, `APOLLO_API_KEY`, `BRAVE_SEARCH_API_KEY`, `COMPANIES_HOUSE_API_KEY`) remain optional super-admin fallbacks.
- `GET/PUT /api/outreach/discover/providers` returns availability/source and saves keys; `POST /api/outreach/discover` supports osm, google_places, foursquare, apollo, brave_search and companies_house. Companies House keys also power registry deep search.

## Platform discovery fallback keys, plan gating & metering (2026-12-20)

- Migration `070_discovery_platform_keys_metering.sql`: `discovery_usage` ledger + `managed_discovery` plan feature for Growth/Business/Unlimited (`enterprise_plans` backfilled).
- Admin Console lets super admin save encrypted platform discovery fallback keys (`platform_settings.discovery.platform_providers`). Resolution order: workspace key, platform key, server env key. Platform/env usage requires `managed_discovery`, enforces monthly workspace quota (Growth 100, Business 500, Unlimited unlimited; override `discoverySearches`), returns 402/429 when blocked, records usage and audit log. Growth card shows quota; workspace keys bypass quota.

## Soft-bounce escalation + deliverability trends/domains (2026-12-20)

- Migration `071_soft_bounce_pause.sql`: leads track soft bounce count/last time and `bounce_paused_at`. Third soft bounce in 14 days pauses sequence, skips remaining drafts, blocks send/research until email update; no suppression added. Email edits reset bounce/paused state and hard-bounced status.
- Insights adds 14-day daily sent/replied/bounced trends and top recipient domains with reply/bounce rates; Growth deliverability card renders both tables and a soft-bounce paused notice.
