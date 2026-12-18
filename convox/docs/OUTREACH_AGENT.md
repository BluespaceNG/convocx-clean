# Growth Agent — Phase 1

Approval-first outbound agent layered on ConvoCX's existing Contacts/CRM, Inbox, AI credits and connected email mailboxes. Nothing sends without a human approving the lead/draft.

## Flow

1. **Import** — paste a domain/website list (one per line) or upload a CSV with `company,domain,name,email,title,location,industry` headers. Leads are deduped by email/domain against the workspace.
2. **Research + qualify** — `POST /api/outreach/campaigns/:id/run` reads each lead's public homepage + one relevant internal page (public HTTP only; DNS/private-IP blocked, redirects revalidated, size capped, timeout 4.5s), extracts title/meta/headings/text/public emails, then asks OpenAI (when a key + AI credits are available) for a fit score, reasons, summary, industry/location and a 3-email sequence. Without AI key/credits a deterministic heuristic + template drafts are used and recorded in `ai_usage_ledger` as `rules`/`fallback`.
3. **Review / approve** — qualified leads enter the Home review queue; approve individually or bulk-approve. Registered contact + company details are linked into CRM contacts (`lifecycle_stage = lead`, source `Growth agent · <campaign>`). Drafts stay editable until sent.
4. **Send** — `POST /api/outreach/leads/:id/send` sends the next approved draft through a connected email channel (Gmail OAuth or IMAP/SMTP) and records the outbound message in a real Inbox conversation. Follow-ups thread on the same conversation/thread; replies stop the sequence.
5. **Reply hand-off** — the email pollers call `recordOutreachReply()` after storing inbound mail (`onInbound` callback). Matching by outreach conversation or contact email marks the lead **replied** (positive intent → **Hot**), skips remaining drafts and surfaces an **Answer** link to the Inbox conversation. Opt-out/negative replies mark the lead **unsubscribed**.

## UI

New **Growth** route/nav (`#/growth`, all non-QA roles):
- **Home** — greeting/pipeline metrics, review queue, replies needing attention (deep link to Inbox), campaign progress, agent activity feed, mailbox/AI setup status.
- **Leads** — filter/search/campaign table, bulk approve qualified, lead dialog with qualification reasons + source, editable contact details, three editable sequence tabs, send controls and per-lead activity.
- **Campaigns** — campaign cards with counts and **Run agent** for queued leads.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/outreach/overview` | Metrics, campaigns, activity, recent replies, review leads, mailboxes, AI status |
| GET | `/api/outreach/leads` | List/filter leads (`status`, `campaign_id`, `search`) |
| GET | `/api/outreach/leads/:id` | Lead + drafts + activity |
| POST | `/api/outreach/import` | Create campaign + leads from CSV/domain rows |
| POST | `/api/outreach/campaigns/:id/run` | Research/qualify/draft up to 25 queued leads |
| POST | `/api/outreach/leads/:id/research` | Re-run research/drafts for one lead |
| PATCH | `/api/outreach/leads/:id` | Edit contact/company fields |
| POST | `/api/outreach/leads/:id/approve` | Approve lead + drafts |
| POST | `/api/outreach/leads/bulk-approve` | Approve up to 100 qualified leads |
| POST | `/api/outreach/leads/:id/reject` | Dismiss lead, skip drafts |
| POST | `/api/outreach/leads/:id/unsubscribe` | Mark unsubscribed, skip drafts |
| PATCH | `/api/outreach/drafts/:id` | Edit draft subject/body |
| POST | `/api/outreach/leads/:id/send` | Send next approved draft from connected mailbox |

## Data

Migration `056_outreach_agent.sql`: `outreach_campaigns`, `outreach_leads`, `outreach_drafts`, `outreach_activities`. New tables are workspace-scoped in every query; all routes require auth (`authMiddleware(true)`). No new env vars.

## Safety / limits

- Human approval gate on every send; unsubscribe/negative reply stops follow-ups; admin can unsubscribe a contacted lead manually.
- SSRF guard on research URLs (private IPv4/IPv6/localhost blocked before fetch, DNS re-checked each redirect), 350KB response cap, 4.5s timeout.
- AI usage recorded in `ai_usage_ledger` (`feature = outreach_agent`), consumes 1 AI credit per researched lead when `ai_assist` is in-plan and a key is configured; falls back cleanly when not.
- Phase 2 (later): automated follow-up scheduling/windows, multi-mailbox rotation/deliverability caps, discovery sources, sequences A/B, analytics.
