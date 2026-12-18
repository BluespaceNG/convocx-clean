# Growth Agent — Phase 1 + Phase 2

Approval-first outbound layered on ConvoCX's existing Contacts/CRM, Inbox, AI credits and connected email mailboxes. Nothing sends without a human approving the lead/draft.

## Flow

1. **Import** — paste a domain/website list (one per line) or upload a CSV with `company,domain,name,email,title,location,industry` headers. Leads are deduped by email/domain against the workspace and checked against the workspace do-not-contact list.
2. **Research + qualify** — `POST /api/outreach/campaigns/:id/run` fetches each lead's public homepage + one relevant internal page (public HTTP only; DNS/private-IP blocked, redirects revalidated, 350KB cap, 4.5s timeout), extracts title/meta/headings/text/public emails, then asks OpenAI (when a key + AI credits are available and AI mode is on) for a fit score, reasons, summary, industry/location and a 3-email sequence. Without AI key/credits (or when the playbook is set to Templates only) a deterministic heuristic + template drafts are used and recorded in `ai_usage_ledger` as `rules`/`fallback`.
3. **Playbook / skills** — every workspace has a Growth playbook (`growth_playbook` workspace setting): ideal customer, offer, proof points, tone, CTA, banned claims, language, AI mode (`ai` or `templates`) and daily send cap (1–200, default 30). It is injected into the AI prompt and the deterministic template fallback.
4. **Review / approve** — qualified leads enter the Home review queue; approve individually or bulk-approve. Registered contact + company details are linked into CRM contacts (`lifecycle_stage = lead`, source `Growth agent · <campaign>`). Drafts stay editable until sent.
5. **Send** — `POST /api/outreach/leads/:id/send` sends the next approved draft through a connected email channel (Gmail OAuth or IMAP/SMTP) and records the outbound message in a real Inbox conversation. Follow-ups thread on the same conversation/thread; replies stop the sequence. Every send is checked against the suppression list, banned/scam phrases and the rolling 24h send cap, and always carries an opt-out footer plus `List-Unsubscribe` header when the mailbox address is known.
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
| GET/PUT | `/api/outreach/playbook` | Read/update workspace playbook (agents skills, AI mode, cap) |
| GET | `/api/outreach/insights` | Learning, pipeline, AI token/credit and safety insights |
| GET/POST | `/api/outreach/suppressions` | List/add workspace do-not-contact entries |
| DELETE | `/api/outreach/suppressions/:id` | Remove a suppression entry |

All routes require auth and the `campaigns` plan feature (Growth plan and above). Mutating routes (import/run/research/approve/reject/lead+draft edits/send/playbook/suppressions) additionally require `growth.manage` — workspace admins/super admins by default, or a role granted it in the RBAC matrix.

## Data

- Migration `056_outreach_agent.sql`: `outreach_campaigns`, `outreach_leads`, `outreach_drafts`, `outreach_activities`.
- Migration `057_outreach_phase2.sql`: draft `original_subject`/`original_body`/`edit_count`/`edited_at`, `outreach_suppressions` table (+ RLS, unique indexes), `growth.manage` permission and default role grants.
- New tables are workspace-scoped in every query. No new env vars.

## Safety / limits

- Human approval gate on every send; approval/send/config requires `growth.manage`; unsubscribe/negative reply stops follow-ups + adds suppression.
- Suppression list checked on import and before every send; covers email or whole-company domain.
- Opt-out footer appended when missing; `List-Unsubscribe: <mailto:...?subject=unsubscribe>` header added on Gmail + SMTP when mailbox address is known.
- Hard-blocked baseline scam phrases (get rich quick, guaranteed returns/profit, risk-free investment, wire transfer, gift cards, seed phrase, SSN, lottery/inheritance, crypto investment/doubling) + admin-configured banned claims from the playbook.
- Rolling 24h workspace daily send cap from the playbook (default 30, max 200).
- Plan gating (`campaigns`) + admin permission (`growth.manage`); all key events written to `outreach_activities`.
- SSRF guard on research URLs (private IPv4/IPv6/localhost blocked before fetch, DNS re-checked each redirect), 350KB response cap, 4.5s timeout.
- AI usage recorded in `ai_usage_ledger` (`feature = outreach_agent`), consumes 1 AI credit per researched lead only when `ai_assist` is in-plan, AI mode is on and a key is configured; falls back cleanly when not. Template-only mode spends 0 credits/tokens.
- **Phase 3 (next)**: scheduled follow-up timing/windows, multi-mailbox rotation/warm-up, A/B subject tests, discovery sources, advanced analytics.

See `docs/GROWTH_AGENT_GUIDE.md` for a plain-language tutorial covering tokens, learning, connected mailboxes and anti-abuse.
