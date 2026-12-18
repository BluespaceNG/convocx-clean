# Growth Agent — Phase 1 + Phase 2 + Phase 3A + Phase 3B + Phase 3C

Approval-first outbound layered on ConvoCX's existing Contacts/CRM, Inbox, AI credits and connected email mailboxes. Nothing sends without a human approving the lead/draft.

## Flow

1. **Import** — paste a domain/website list (one per line) or upload a CSV with `company,domain,name,email,title,location,industry` headers. Leads are deduped by email/domain against the workspace and checked against the workspace do-not-contact list.
2. **Research + qualify** — `POST /api/outreach/campaigns/:id/run` fetches each lead's public homepage + one relevant internal page (public HTTP only; DNS/private-IP blocked, redirects revalidated, 350KB cap, 4.5s timeout), extracts title/meta/headings/text/public emails, then asks OpenAI (when a key + AI credits are available and AI mode is on) for a fit score, reasons, summary, industry/location and a 3-email sequence. Without AI key/credits (or when the playbook is set to Templates only) a deterministic heuristic + template drafts are used and recorded in `ai_usage_ledger` as `rules`/`fallback`.
3. **Playbook / skills** — every workspace has a Growth playbook (`growth_playbook` workspace setting): ideal customer, offer, proof points, tone, CTA, banned claims, language, AI mode (`ai` or `templates`) and daily send cap (1–200, default 30). It is injected into the AI prompt and the deterministic template fallback.
4. **Review / approve** — qualified leads enter the Home review queue; approve individually or bulk-approve. Registered contact + company details are linked into CRM contacts (`lifecycle_stage = lead`, source `Growth agent · <campaign>`). Drafts stay editable until sent.
5. **Send / schedule** — `POST /api/outreach/leads/:id/send` sends the next approved draft through a connected email channel (Gmail OAuth or IMAP/SMTP) and records the outbound message in a real Inbox conversation. Follow-ups thread on the same conversation/thread; replies stop the sequence. Every send is checked against the suppression list, banned/scam phrases and the rolling 24h send cap, and always carries an opt-out footer plus `List-Unsubscribe` header when the mailbox address is known.
   - **Manual scheduling (calendar):** `POST /api/outreach/drafts/:id/schedule` books an approved draft for a future ISO time (or clears it). Scheduled drafts appear in the Growth Calendar tab and in `GET /api/outreach/calendar`.
   - **Campaign schedule:** each campaign has timezone, weekday `send_days`, send window (`send_window_start`/`send_window_end`), `follow_up_delay_days` and `auto_followups`. With auto follow-ups on, after Email 1/Follow-up 1 sends the next **already approved** draft is auto-scheduled at `delay + next allowed window` in the campaign timezone. A reply/unsubscribe stops the sequence as before.
   - **Scheduled worker:** the backend tick (60s) processes due `scheduled_at` approved drafts under a DB lease (`schedule_lock_until`), sends using the same guardrails/mailbox, retries transient failures (daily cap/mailbox/5xx) up to 3 times, and records `schedule_error` + `send.schedule_failed` activity for human review on permanent failure.
6. **Reply hand-off** — the email pollers call `recordOutreachReply()` after storing inbound mail (`onInbound` callback). Matching by outreach conversation or contact email marks the lead **replied** (positive intent → **Hot**), skips remaining drafts and surfaces an **Answer** link to the Inbox conversation. Opt-out/negative replies mark the lead **unsubscribed** and automatically add the recipient to the workspace suppression list.

## Learning loop (Phase 2)

- Editing a draft preserves `original_subject`/`original_body` plus `edit_count`/`edited_at`, and records a `draft.edited` activity.
- Positive-reply sent drafts are retrieved (max 2, truncated to 450 body chars) as compact style references in future AI prompts — no model fine-tuning and bounded token cost.
- `GET /api/outreach/insights` aggregates pipeline conversion, first-touch step performance, draft edit rate, AI calls/tokens, monthly credits used/limit and safety counters (suppressed contacts, sent last 24h vs cap).

## UI

**Growth** route/nav (`#/growth`, plan-gated by `campaigns`):
- **Home** — greeting/pipeline metrics, review queue, replies needing attention (deep link to Inbox), campaign progress, agent activity feed, mailbox/AI setup status.
- **Leads** — filter/search/campaign table, bulk approve qualified, lead dialog with qualification reasons + source, editable contact details, three editable sequence tabs, send controls and per-lead activity.
- **Campaigns** — campaign cards with counts and **Run agent** for queued leads.
- **Playbook** — agent skills form, AI mode/template switch, daily send cap, do-not-contact list add/remove, how-it-works guide.
- **Insights** — pipeline outcomes, AI token/credit usage, learning/edit stats, reply examples, step performance and safety counters.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/outreach/overview` | Metrics, campaigns, activity, recent replies, review leads, mailboxes, AI status |
| GET | `/api/outreach/leads` | List/filter leads (`status`, `campaign_id`, `search`) |
| GET | `/api/outreach/leads/:id` | Lead + drafts + activity |
| POST | `/api/outreach/import` | Create campaign + leads from CSV/domain rows (skips duplicates + suppressed) |
| POST | `/api/outreach/campaigns/:id/run` | Research/qualify/draft up to 25 queued leads |
| POST | `/api/outreach/leads/:id/research` | Re-run research/drafts for one lead |
| PATCH | `/api/outreach/leads/:id` | Edit contact/company fields |
| POST | `/api/outreach/leads/:id/approve` | Approve lead + drafts |
| POST | `/api/outreach/leads/bulk-approve` | Approve up to 100 qualified leads |
| POST | `/api/outreach/leads/:id/reject` | Dismiss lead, skip drafts |
| POST | `/api/outreach/leads/:id/unsubscribe` | Mark unsubscribed, skip drafts, add suppression |
| PATCH | `/api/outreach/drafts/:id` | Edit draft subject/body (records original + edit provenance) |
| POST | `/api/outreach/leads/:id/send` | Send next approved draft from connected mailbox (guardrail checks) |
| PATCH | `/api/outreach/campaigns/:id` | Edit campaign timezone, send window, send days, follow-up delay, auto follow-ups |
| GET | `/api/outreach/calendar` | Scheduled approved drafts in a date range (Calendar tab) |
| POST | `/api/outreach/drafts/:id/schedule` | Schedule / reschedule / cancel an approved draft for future send |
| GET/PUT | `/api/outreach/booking-link` | Read/create or update the current agent's public booking availability |
| GET | `/api/outreach/meetings` | List workspace meetings in a date range (Calendar) |
| GET | `/api/outreach/meetings/upcoming` | Meetings starting soon for current agent (in-app alert) |
| GET | `/api/outreach/meetings/:id` | Meeting prep detail: meeting + contact + lead + research/drafts + activity |
| POST/PATCH | `/api/outreach/meetings` / `/meetings/:id` | Book a manual meeting / reschedule, edit, complete or cancel |
| POST | `/api/outreach/meetings/:id/reassign` | Manager: reassign meeting + contact owner + lead owner + conversation assignee |
| POST | `/api/outreach/leads/:id/reassign` | Supervisor/admin (`growth.reassign`): reassign lead owner, contact, conversation and future scheduled meetings |
| GET/POST | `/api/outreach/calendar-blocks` | List/create global or agent calendar blocks/leave with OOO settings |
| PATCH/DELETE | `/api/outreach/calendar-blocks/:id` | Edit/remove block (own agent allowed; global/others require admin/supervisor) |
| GET/POST | `/api/booking/:token` (public, no auth) | Customer-facing booking availability + atomic slot booking linked to CRM/lead |
| GET/PUT | `/api/outreach/playbook` | Read/update workspace playbook (agents skills, AI mode, cap) |
| GET | `/api/outreach/insights` | Learning, pipeline, AI token/credit and safety insights |
| GET/POST | `/api/outreach/suppressions` | List/add workspace do-not-contact entries |
| DELETE | `/api/outreach/suppressions/:id` | Remove a suppression entry |

All routes require auth and the `campaigns` plan feature (Growth plan and above). Mutating routes (import/run/research/approve/reject/lead+draft edits/send/playbook/suppressions) additionally require `growth.manage` — workspace admins/super admins by default, or a role granted it in the RBAC matrix.

## Data

- Migration `056_outreach_agent.sql`: `outreach_campaigns`, `outreach_leads`, `outreach_drafts`, `outreach_activities`.
- Migration `057_outreach_phase2.sql`: draft `original_subject`/`original_body`/`edit_count`/`edited_at`, `outreach_suppressions` table (+ RLS, unique indexes), `growth.manage` permission and default role grants.
- Migration `058_outreach_phase3_schedule.sql`: campaign timezone/window/send days/follow-up delay/auto follow-ups; draft `scheduled_at`/`scheduled_by`/`schedule_error`/`schedule_attempts`/`schedule_lock_until` + scheduled indexes.
- Migration `059_growth_meetings_booking_phase3b.sql`: `outreach_leads.owner_id`, `outreach_booking_links` (per-user public token + availability), `outreach_meetings` (scheduled_at/status/assigned_to/lead/contact/conversation/reminder_sent_at).
- Migration `060_growth_phase3c_calendar_blocks_ooo.sql`: `outreach_calendar_blocks` (global `user_id NULL` or agent leave/block, timezone, auto-reply flag/message, backup agent) + `growth.reassign` permission.
- New tables are workspace-scoped in every query. No new env vars.

## Safety / limits

- Human approval gate on every send; approval/send/config requires `growth.manage`; unsubscribe/negative reply stops follow-ups + adds suppression.
- Suppression list checked on import and before every send; covers email or whole-company domain.
- Opt-out footer appended when missing; `List-Unsubscribe: <mailto:...?subject=unsubscribe>` header added on Gmail + SMTP when mailbox address is known.
- Hard-blocked baseline scam phrases (get rich quick, guaranteed returns/profit, risk-free investment, wire transfer, gift cards, seed phrase, SSN, lottery/inheritance, crypto investment/doubling) **plus Nigerian/West-African patterns**: next of kin/estate claims, advance-fee/419, Nigerian prince, BVN/NIN requests (request phrasing only — protecting your BVN is allowed), CBN/EFCC/NNPC/FIRS payment or contract, oil bloc/government contract allocation, customs clearance/upfront fee, money ritual/juju money, money/dollar doubling, Ponzi/MMM, bullion van, diplomatic consignment/trunk box + admin-configured banned claims from the playbook.
- Rolling 24h workspace daily send cap from the playbook (default 30, max 200).
- Plan gating (`campaigns`) + admin permission (`growth.manage`); all key events written to `outreach_activities`.
- SSRF guard on research URLs (private IPv4/IPv6/localhost blocked before fetch, DNS re-checked each redirect), 350KB response cap, 4.5s timeout.
- AI usage recorded in `ai_usage_ledger` (`feature = outreach_agent`), consumes 1 AI credit per researched lead only when `ai_assist` is in-plan, AI mode is on and a key is configured; falls back cleanly when not. Template-only mode spends 0 credits/tokens.
- **Phase 3B (shipped)**: agent meeting calendar, public customer booking links (availability timezone/days/window/slot length, double-book protection), meeting prep view pulling the full contact/lead/Inbox/activity record, meeting reminders (~10 min before start via in-app banner/activity + web push when configured), reschedule/complete/cancel, reassign meeting + customer/lead/contact/conversation to another active agent, `{{booking_link}}` placeholder replacement at send time.
- **Phase 3C (shipped)**: global + per-agent calendar blocks/leave, OOO auto-replies on inbound shared-mailbox email, shared-mailbox routing to the customer’s owner, agent display-name sender identity that follows reassignment, supervisor-only reassignment (`growth.reassign`).
- **Phase 3D (next)**: multi-mailbox rotation/warm-up, A/B subject/sequence tests, discovery sources, advanced deliverability/analytics.

## Meetings, booking & reassignment (Phase 3B)

- **Booking link**: every agent has a per-user token under `outreach_booking_links` (`GET/PUT /api/outreach/booking-link`). Availability is timezone, weekdays, window start/end and slot minutes. Calendar tab shows the link + copy button + Availability dialog.
- **Public booking**: `GET/POST /api/booking/:token` (no auth) returns open slots and atomically books a slot under a row lock; creates/links the CRM contact, matches an existing Growth lead by email, creates `outreach_meetings`, logs activity and notifies the agent (push if configured).
- **Meeting prep**: Calendar shows meeting events; opening prep (`GET /api/outreach/meetings/:id`) shows customer contact/company/lifecycle/lead score/fit reasons/research summary/outreach drafts/activity, plus `tel:` call link, Open Inbox conversation, complete/cancel, reschedule, and reassign.
- **Reminders**: backend 60s worker calls `processMeetingReminders()`: meetings within 10 minutes (or up to 30 minutes past start) get `reminder_sent_at`, a `meeting.reminder` activity and push to the assigned agent (`/#/growth?meeting=<id>` opens prep); Growth polls `/meetings/upcoming` for the in-app alert banner.
- **Reassignment**: **supervisors/admins only** (`growth.reassign`, seeded true for workspace_admin/super_admin; `growth.manage` alone is not enough). Reassign a meeting (`POST /meetings/:id/reassign`) or a lead (`POST /leads/:id/reassign`, optionally moving future meetings). Updates meeting `assigned_to`, contact `owner_id`, lead `owner_id`, linked conversation `assigned_to`, with audit activity. UI hides reassignment controls for non-supervisors.
- **Booking placeholder**: drafts can include `{{booking_link}}` (AI prompt mentions it); at send time it is replaced with `https://<APP_DOMAIN>/#/book/<sender token>`.

## Calendar blocks, leave & shared-mailbox identity (Phase 3C)

- **Blocks/leave**: `outreach_calendar_blocks` can be workspace-wide (`user_id NULL`, e.g. public holiday/closure) or per-agent (leave/training/busy), with start/end in a timezone, optional notes, backup agent, and optional OOO auto-reply message. Global/other-agent blocks require `growth.manage`/supervisor; an agent can block their own calendar.
- **Booking availability** (`GET/POST /api/booking/:token`) excludes any slot overlapping a global block or that agent's own blocks (existing meetings are still excluded too).
- **Out-of-office auto-reply**: when an inbound email lands on a shared mailbox and the conversation's assigned agent (or a global block) has an active block with `auto_reply_enabled`, the shared mailbox sends one auto-reply per conversation per 12h using the agent's display name, return date and backup agent. The auto-reply is stored in the Inbox thread with `metadata.ooo=true/autoReply=true`; automated senders/no-reply addresses and self-mail are skipped. Custom message supports `{{agent_name}}`, `{{return_date}}`, `{{backup_name}}`.
- **Shared mailbox routing**: inbound email on an unassigned conversation is routed to the lead/contact owner (`routeInboundEmailConversation` callback in the email poller). When a supervisor reassigns the meeting/customer, meeting `assigned_to`, contact/lead owner and conversation `assigned_to` move to the new active agent.
- **Agent sender name**: the mailbox address stays the one shared connected mailbox; outbound replies use `"Agent Name" <shared@domain>` resolved from the current conversation assignee/lead owner/contact owner. After reassignment the next reply/outreach email automatically uses the new agent’s display name. Gmail raw From header and IMAP/SMTP From name both support this.
- **Supervisor-only reassignment**: new RBAC permission `growth.reassign` (admins/super admins default; agents/custom roles false). Reassignment endpoints reject callers with only `growth.manage`; UI shows a restricted notice.

See `docs/GROWTH_AGENT_GUIDE.md` for a plain-language tutorial covering tokens, learning, connected mailboxes, anti-abuse, scheduling, booking and reassignment. See `docs/GROWTH_LOAD_TEST.md` for the stress/load test plan.
