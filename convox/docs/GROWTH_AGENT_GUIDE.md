# Growth Agent — plain-language guide

This guide explains what exists today, what it costs, how it learns, where emails come from, how abuse is blocked, and why this is different from just typing a prompt into a regular AI chat.

## 1. Where the phases stand

| Phase | Status | What it covers |
|---|---|---|
| **Phase 1** | **Shipped** | Import leads (CSV/domains), safe public website research, AI or template qualification + 3-email drafts, approval-first review, send via connected mailbox, reply detection → Inbox hand-off, Growth Home/Leads/Campaigns UI. |
| **Phase 2** | **Shipped in this cycle** | Workspace Playbook (agent skills), edit/reply learning loop + Insights tab, do-not-contact suppression list, opt-out footer + `List-Unsubscribe`, banned/scam phrase lint, daily send cap, plan gating (`campaigns`) + `growth.manage` permission, token/credit transparency. |
| **Phase 3A** | **Shipped in this cycle** | Follow-up scheduling + Calendar tab, campaign timezone/send windows/send days, auto follow-ups for already-approved drafts, scheduled-send worker with leases/retries, extended Nigerian/African scam-pattern lint. |
| **Phase 3B** | **Shipped in this cycle** | Agent meeting calendar, public customer booking link, double-book protection, meeting reminders + prep view (customer record pulled up before calling/messaging), reschedule, reassign meeting/customer/contact/conversation to another active agent, `{{booking_link}}` placeholder in outreach emails. |
| **Phase 3C** | **Shipped in this cycle** | Global (everyone) and per-agent calendar blocks/leave; booking availability excludes blocked dates; out-of-office auto-replies on inbound shared-mailbox email (agent display name, return date, backup, 12h throttle); shared-mailbox inbound routing to the customer’s owner; agent sender display name that changes on reassignment; supervisor-only reassignment (`growth.reassign`). |
| **Phase 3C follow-up** | **Shipped** | Booking reschedule on the same meeting with manage link + `.ics` invite emails (and downloadable `.ics`); Inbox/Contacts people not yet in Growth surfaced with one-click “Add to Growth”; calendar 2/3 grid + 1/3 meetings/scheduled rail; OOO templates prefilled per block type and signed by agent; supervisor agent-calendar selector + per-agent availability editing; plain, non-AI writing style guidance in drafts. |
| **Phase 3D** | **Partially shipped** | Shipped: automatic inbound bounce parsing/suppression, hard/soft bounce tracking, per-campaign deliverability analytics and recent bounces in Insights, multi-mailbox rotation with per-mailbox warm-up caps and thread mailbox affinity, A/B Email 1 subject+body and Follow-up 1/2 variant tests with manual or automatic winner apply, free OpenStreetMap plus optional Google Places discovery, Listclean 10-lead cleaning and async batch jobs up to 3,000 leads, and 7d/30d plus per-mailbox deliverability analytics. Remaining: additional paid discovery providers beyond OSM/Google Places. |

The product is **not finished** yet; **Phase 3D** above is the remaining Growth work. Existing Inbox, Contacts/CRM, channels, billing and mobile work remain intact.

## 2. Ten-minute walkthrough

1. **Connect your mailbox** in Channels (Gmail OAuth or IMAP/SMTP). This is the only address Growth uses to send.
2. Open **Growth → Playbook** and fill your real business context: ideal customer, offer, proof points, tone, CTA, claims to avoid, language, AI mode and daily cap. Save.
3. Click **Import leads**; paste domains/websites (one per line) or upload a CSV. Suppressed and duplicate contacts are skipped.
4. The agent researches each public website locally and drafts qualification reasons + 3 emails. In AI mode this uses 1 credit per lead; in Templates mode it uses 0 credits.
5. Review in **Leads**: read why the lead was picked, edit contact details or any draft, then **Approve**. Nothing sends automatically.
6. Pick the connected mailbox and **Send Email 1**. Follow-ups 1 and 2 stay ready for later sends.
7. **Schedule follow-ups** (optional): in Campaigns → **Edit schedule**, set the timezone (e.g. `Africa/Lagos`), weekday send days, send window (e.g. 09:00–17:00), follow-up delay (days) and whether **auto follow-ups** should schedule the next *already approved* draft after each send. You can also schedule/reschedule/cancel any approved draft manually from the lead dialog. **Calendar** shows scheduled sends on a month grid + list; click an event to open the lead. The backend worker sends due scheduled drafts through the same approval/compliance/mailbox guardrails and stops on reply/unsubscribe.
8. **Customer books a meeting** (optional): in Growth → Calendar copy your **booking link** and share it; set your availability (timezone, days, hours, slot length). The customer picks a slot and enters their details — the meeting is booked atomically, linked to their CRM contact/lead, and the assigned agent is notified. You can also book a meeting directly from a lead dialog.
9. At meeting time the system notifies the assigned agent (in-app banner + web push where configured) and **Open prep** pulls up the customer record: contact/email/phone/company, lifecycle, lead score/fit reasons/research, outreach history and recent activity, with Call (`tel:`) and Open Inbox actions.
10. **If an agent is sick/resigns**: a **supervisor/admin** (or a role explicitly granted `growth.reassign`; `growth.manage` alone is not enough) can reassign the meeting from prep or the whole customer from the lead dialog. This moves the meeting, CRM contact, lead owner and Inbox conversation (and optionally future meetings) to the new active agent. Meetings can also be rescheduled/completed/cancelled.
11. **Leave, global blocks & out-of-office**: in Calendar → **Block dates / Leave**, choose **Only me**, another agent, or **Everyone (global)** for holidays/company closure. Blocks remove booking slots (global blocks apply to all agents). Turn on OOO auto-reply to send one reply per conversation per 12h to inbound shared-mailbox email while the block is active; you can add a backup agent and custom text with `{{agent_name}}`, `{{return_date}}`, `{{backup_name}}`.
12. **Shared mailbox & agent identity**: the connected mailbox address stays shared (e.g. `team@company.com`). Inbound email on an unassigned conversation is routed to the lead/contact owner. Replies are sent from that same shared address but with `From: "Agent Name" <team@company.com>` resolved from the current conversation/lead/contact owner. When a supervisor reassigns the customer, the next reply uses the new agent’s display name — no mailbox change needed.
13. When the prospect replies, the email lands in the normal **Inbox**. The lead turns **Replied/Hot**, remaining drafts are skipped, and the Growth Home shows an **Answer in Inbox** link. Opt-out replies mark the lead **Unsubscribed** and add them to the do-not-contact list automatically.
14. **Insights** shows reply/hot/unsubscribe rates, human edits, step performance, token/credit usage, suppression count and today's send volume.

## 3. Tokens and cost — designed to stay small

- **Website research is local → 0 tokens.** ConvoCX fetches the public homepage + one relevant internal page itself, strips scripts/boilerplate and keeps a short excerpt and headings.
- **One bounded AI call per lead.** The condensed research + lead fields + compact playbook + at most two short winning examples go to the model. The response (score, reasons, summary, 3 drafts) is capped at about 1,400 output tokens. It is one call per lead, not a long chat.
- **Explicit budget controls.** Each AI lead consumes 1 AI credit from your plan (only when `ai_assist` is enabled, AI mode is on and an OpenAI key exists). If credits/key are unavailable, Growth silently and honestly falls back to deterministic templates recorded as `rules`/`fallback` in the AI usage ledger.
- **Zero-token mode.** Set Playbook → AI mode = **Templates only** to generate drafts with no model spend at all.
- **Visible usage.** Insights shows calls, prompt/completion tokens, total tokens and monthly credit usage vs limit. Staging currently reports `ai_configured:false`, so it runs template mode until a key is configured.

## 4. Skills and learning

**Skills = your Playbook.** Instead of repeating instructions in every chat, the workspace stores structured rules: ICP, offer, proof, tone, CTA, banned claims, language. Every AI prompt and template draft reads the same playbook, so quality improves through better context, not gigantic prompts.

**Booking link placeholder:** drafts may include `{{booking_link}}` (the AI prompt allows it); it is replaced on send with the sender's public booking link (`https://<host>/#/book/<token>`).


### Booking reschedule and calendar invites

- Every public booking returns a manage link in the confirmation email and on the confirmation card. The customer can **Change date** on the same meeting; the server re-validates slot availability (excluding the current meeting), increments the calendar sequence and logs `meeting.rescheduled`.
- A plain-text confirmation/reschedule email is sent from the connected shared mailbox with the agent display name and an attached `meeting.ics`. The confirmation card also has a downloadable `.ics` link. If no mailbox is connected, the booking still succeeds and the `.ics` download still works.
- In the Calendar tab the month grid takes roughly two thirds of the width and the **Meetings** + **Scheduled sends** rail takes one third. Supervisors (`growth.manage` / `growth.reassign`) get a **Calendar** selector to view an agent’s calendar, booking link and availability, and can edit that agent’s availability or add leave for them.
- OOO auto-reply text is prefilled according to the block type (leave, holiday, training, busy) and signed with `{{agent_name}}`, which the backend replaces with the actual agent display name at send time.

### Existing Inbox contacts

Growth → Leads shows **Contacts in Inbox not in Growth** for contacts that already have an email and conversation history but no Growth lead. **Add to Growth** (or **Add all**) links the existing contact and latest conversation, files them under the **Inbox contacts** campaign and puts them in Needs review (or Queued if there is no conversation yet). This is why a customer who previously emailed the shared mailbox can be surfaced in Growth instead of appearing invisible.


### Specific first emails and booking from conversations

- The first email must include at least one concrete thing learned from the website research (a heading, offer, service or line), the business problem that suggests, and a short preview of what to cover on the call. Generic "I came across your site" copy is explicitly rejected by the prompt and the fallback template cites the research detail and a call agenda.
- Agents can create a meeting from any conversation (**Book meeting** in the thread toolbar) or from a live call on Phone & QA (**Book follow-up**). The meeting is linked to the conversation and contact when available.


### Research visibility and booking safeguards

- **Research is visible in the draft UI** — a lead's website findings (headings, meta description and page excerpt) appear beside the sequence, and Email 1 shows which research was used. Drafts created by the older generic template are flagged with a one-click **Refresh research & drafts** action. The local template fallback now puts the concrete finding in Email 1's subject and body, names the likely business problem and previews the call agenda.
- **Manual booking checks availability** — quick booking from Inbox/live calls (and rescheduling) rejects slots inside global/agent calendar blocks, overlapping an existing scheduled meeting for the agent, or outside the agent's booking-link working days/hours.
- **Meeting emails carry calendar links** — booking and reschedule emails include Google Calendar, Outlook Calendar and `.ics` download links; the `.ics` attachment is still included.
- **Channels** — Growth sequences currently send through the connected shared email mailbox only. The booking link can be shared manually on other connected channels from Inbox; automated WhatsApp/SMS/Instagram sequencing is not enabled yet.

### Writing style

Growth drafts follow a plain, human style: short specific notes, contractions, varied sentences, no bullet lists or markdown, no em/en dashes and no common AI clichés. The rules are applied in the Growth playbook prompt (`GROWTH_WRITING_STYLE`), the deterministic template fallback and a post-processing normalizer for model output. The long-dash rule is based on the patterns catalogued by the MIT-licensed [avoid-ai-writing](https://github.com/conorbronsdon/avoid-ai-writing) project; no code is copied from it.

**Brand Voice vs Growth Playbook:** they are different layers and both remain.
- **Brand Voice** (AI hub) is the long-lived workspace voice for *inbound AI replies, widget AI and general assistant tone*: business identity, mission, audience, tone sliders and example responses.
- **Growth Playbook** is **outbound-specific skills** for the Growth Agent: ICP/qualification guidance, offer, proof points, outbound CTA, banned claims, language, AI/template mode and daily send cap.
- Growth drafting uses the Playbook + Brand Voice together (Brand Voice adds business identity/tone, Playbook adds outbound strategy/rules). Brand Voice was **not replaced**.

**Learning = recorded feedback, not magic.** The agent has no hidden fine-tuning:
- Human edits preserve the original agent draft and count (`edit_count`) and are logged as `draft.edited`.
- Replies are classified as hot/neutral/negative and attached to the lead.
- Up to two sent drafts from prospects who replied positively become compact style examples in future prompts (structure/tone only; capped at 450 body chars each to control tokens).
- Insights shows the edit rate, reply rates by first-touch step and the reply examples being used as signals.
This is explainable, cheap and safe — you can see exactly what shaped a draft.

## 5. Human channels are untouched; sender identity is your mailbox

- The normal human-to-human Inbox (Gmail OAuth, IMAP/SMTP, email pollers, threads, assignments, replies) keeps working as before.
- Growth creates a real conversation + outbound message so replies arrive in the same Inbox thread. Until the prospect replies, outreach conversations are hidden from the Inbox list so bulk sends don't bury real chats; on the first inbound reply the conversation appears normally and the remaining drafts stop.
- **Every outreach email is sent through the mailbox you connected in Channels** using the existing `sendEmailReply` path — Gmail OAuth or your IMAP/SMTP credentials. ConvoCX does not provide its own sending address and does not send from a `@convocx.com` mailbox.
- Replies go to that mailbox and are polled into ConvoCX; your team can answer directly in Inbox or from the mailbox itself.

## 6. Anti-abuse and unethical-use guardrails

What we enforce now:
1. **Human approval gate** — no send until a person approves the lead/drafts; nothing auto-sends.
2. **Role + plan control** — Growth requires the `campaigns` plan feature; approve/send/playbook/suppression actions require `growth.manage` (workspace admins/super admins by default, or a custom role explicitly granted it). Plain agents stay read-only.
3. **Do-not-contact list** — suppressed emails/domains are skipped on import and blocked at send. Opt-out replies and manual unsubscribes are added automatically. Admins can add/remove entries; every change is logged.
4. **Mandatory opt-out** — an opt-out footer is appended when a draft lacks one, and `List-Unsubscribe: <mailto:...?subject=unsubscribe>` is added on Gmail + SMTP when the mailbox address is known. Draft 3 templates include an opt-out; AI prompts require one.
5. **Banned/scam phrase lint** — hard-blocks baseline scam patterns (get rich quick, guaranteed returns/profit, risk-free investment, wire transfer, gift cards, seed phrase, SSN, lottery/inheritance, crypto investment/doubling) **plus Nigerian/African patterns**: next of kin/estate claims, advance-fee/419, Nigerian prince, BVN/NIN request phrasing (protecting your BVN is allowed), CBN/EFCC/NNPC/FIRS payment or contract, oil bloc/government contract allocation, customs clearance/upfront fee, money ritual/juju money, money/dollar doubling, Ponzi/MMM, bullion van, diplomatic consignment/trunk box — plus any custom banned claims from your playbook. The sender must edit the draft.
6. **Daily send cap** — rolling 24h workspace cap from the playbook (default 30, max 200) prevents runaway blasts.
7. **Safe research** — SSRF guard blocks private/local IPs before fetch, re-checks DNS on every redirect, limits redirects, response size (350KB) and timeout (4.5s). Research only reads public HTTP(S) pages.
8. **Audit trail** — import, qualification, approval, edits, sends, replies, unsubscribes, playbook and suppression changes are recorded in `outreach_activities` and `ai_usage_ledger`.
9. **Reply stop** — any reply stops follow-ups; negative/opt-out replies also suppress the recipient.

Important limits: no software can guarantee legal compliance in every jurisdiction. Teams must still follow applicable anti-spam/privacy laws, have a legitimate basis to contact prospects, and avoid deceptive claims. The guardrails reduce risk and make abuse visible/reviewable; they are not a substitute for your own policies and acceptable-use terms.

## 7. Why a regular AI chat can't do this

A normal chat window can write a nice email, but it cannot safely run an outbound workflow. ConvoCX pairs AI with deterministic software around it:

| Real-world need | Regular AI chat | ConvoCX Growth Agent |
|---|---|---|
| Access your actual lead list/CRM | You paste fragments manually | Workspace leads linked to Contacts/CRM and deduped |
| Read a prospect's website accurately | You copy-paste or it hallucinates | SSRF-safe local fetcher reads the live public site; extracts evidence |
| Send from your real identity | No mailbox/thread | Uses your connected Gmail/IMAP/SMTP mailbox, creates a real Inbox thread |
| Handle replies | You check another app | Pollers detect replies, mark Hot/Unsubscribed, stop follow-ups, link to Inbox |
| Human control/audit | None | Approval gate, `growth.manage` permission, activity + AI usage ledger |
| Respect do-not-contact | You might forget | Persistent suppression list checked on import + send, auto-filled on opt-out |
| Stay on-brand/truthful | Re-explain every chat | Structured Playbook skills + banned-claim lint + truthfulness rules |
| Learn from outcomes | Starts fresh every chat | Edit provenance + reply analysis + compact winning-example retrieval |
| Scheduling/follow-ups | You must remember to come back | Calendar, campaign timezone/windows/send days, auto-scheduled approved follow-ups, worker with retries |
| Cost predictability | Unpredictable long chats | Local research, one bounded call per lead, 1 credit, template fallback, caps |
| Abuse resistance | None | Plan/role gates, scam lint, caps, opt-out headers/footer, audit trail |

That is the core idea: **AI is one bounded component inside an accountable workflow.** The durable value is the CRM context, connected mailbox, safety controls, learning loop and human hand-off around it — things a stateless chat window cannot own.

### Lead score, first email template, research quality and calendar booking

- **Lead score** — local scoring starts at 42 points, adds 18 for a reachable public website with title/description/text, 8 for at least 40 words of extracted site text, 12 for a contact email, 5 for a named contact, 5 for industry/location context and 6 when site language matches outreach intent words. The result is capped at 96 (floor 10). AI mode asks the model for a 0-100 fit score from the research and playbook. The lead detail shows the score breakdown and the active qualification threshold.
- **Configuration** — Growth → Playbook now includes **Qualify lead at score** (0-100, default 35) and optional **First email subject/body templates**. Template placeholders: `{{first_name}}`, `{{company}}`, `{{finding}}`, `{{evidence}}`, `{{problem}}`, `{{offer}}`, `{{proof}}`, `{{cta}}`, `{{agenda}}`, `{{sender}}`, `{{booking_link}}`. Templates apply to the local fallback and are included in the AI prompt; blank fields use the built-in specific research draft.
- **Research extraction** — public page scraping strips unclosed script/style blocks, CSS rules and stylesheet leftovers so truncated pages do not leak CSS into drafts. Pages that redirect to a sign-in wall are marked as limited research instead of citing login UI text.
- **Book meeting dialog** — shows the agent's real open slots from their booking availability (same maths as the public booking page), lists booked meetings and calendar blocks, and replaces blind date entry. Selecting an existing booked meeting or hitting a backend conflict switches to **Reschedule meeting** mode for that same meeting instead of creating a second meeting.

### Customer-scoped Book meeting calendar, business email discovery and LinkedIn

- **Book meeting calendar** — `GET /api/outreach/booking-availability` now accepts `leadId`, `contactId` and/or `conversationId` and returns a complete 14-day `calendarDays` view: open slots, non-working weekdays, agent/global leave or calendar blocks, and booked/full statuses. Only scheduled meetings for the same customer and the current agent are listed with a Reschedule action. Other customers' meetings, and any meeting assigned to another agent, are never shown. If the same customer already has a meeting with the agent, the dialog opens directly in Reschedule mode and the backend rejects a new booking with `MEETING_CUSTOMER_ALREADY_BOOKED` + `existingMeeting`.
- **Finding the business email** — research extracts public emails from page text, `mailto:` links, Cloudflare-protected `data-cfemail`/`email-protection#` values and JSON-LD `email` fields. It crawls up to two prioritised internal pages (contact, about, services, company) and probes `/contact` or `/contact-us` when no email is found yet. The lead dialog shows who emails send to, warns when no email was found, lists emails discovered on the website with one-click fill, and blocks approving a lead until a valid business email is present.
- **LinkedIn manual outreach** — research saves a company LinkedIn URL when found on the site. The lead dialog shows Open company LinkedIn and Find contact on LinkedIn links. Automated LinkedIn connection requests or DMs are not supported through LinkedIn's standard API and should stay manual to avoid account restrictions.

### Decision-maker discovery, email verification, LinkedIn touch logging & registry links

- **Decision-maker discovery** — research now crawls up to three prioritised pages (contact, leadership/team, about/services/company), extracts named people with roles (founder, CEO, managing director, owner, partner, manager, head of...) and stores them in `research.decisionMakers`. The lead dialog shows each person with a prefilled LinkedIn search link. Draft personalisation uses the first decision maker when the lead has no named contact.
- **Email verification** — migration `063_outreach_email_verification.sql` adds `email_status`, `email_verified_at` and `email_status_note`. `POST /api/outreach/leads/:id/verify-email` runs syntax, disposable-domain, role-inbox (info/support/sales etc) and DNS MX checks without a paid provider. Lead dialog shows Verified business email, Role inbox, Invalid or Not verified and a Verify email button. Approval and send verify when needed and block invalid/disposable addresses with `OUTREACH_EMAIL_INVALID`; changing the email clears verification.
- **LinkedIn manual touches** — `POST /api/outreach/leads/:id/linkedin-touch` logs a connection/message/InMail/other touch in outreach activities and optionally creates a CRM follow-up task (due date, assigned to lead owner) visible in Tasks. The lead dialog includes method, note and follow-up reminder controls. No automated LinkedIn actions.
- **Registry lookup links** — lead dialog links to CAC Nigeria, UK Companies House, OpenCorporates and SEC EDGAR with the company name prefilled. Public search is free; certified extracts or premium provider data may carry official or subscription fees.
- **Paid enrichment (not enabled without provider key)** — optional Apollo, Hunter, Lusha, RocketReach, People Data Labs or Clearbit connections require a provider account/API key and should be metered per workspace with source and confidence shown.

### Placeholder/testimonial email filtering, registry deep search & paid provider settings

- **Research email filtering** — public email extraction now strips testimonial/review/blockquote sections, rejects placeholder locals/domains (`you@yourcompany.com`, `support@yourdomain.tld`, `hello@yourdomain.tld`, `example.com`, `domain.tld`, etc), validates TLD endings (`allpost.cosupport` / `emailhello@allpost.co` are rejected as malformed), prefers emails on the company's own domain and drops consumer inboxes (Gmail/Yahoo/Outlook) when they appear as public contacts. Existing stored research JSON is sanitized in the lead UI, and rerunning research updates it.
- **Business registration deep search** — `GET /api/outreach/registry-search` calls the UK Companies House public API when `COMPANIES_HOUSE_API_KEY` is set (free developer key) and returns company matches plus directors/officers. Without a key it returns official CAC Nigeria, Companies House, OpenCorporates and SEC EDGAR links with cost notes. CAC and OpenCorporates APIs/premium data may require separate accounts/fees.
- **Paid contact provider settings** — Growth → Playbook → Paid contact provider (Hunter.io) stores an encrypted workspace API key (`growth_providers` setting) with an enabled toggle. `GET/PUT /api/outreach/providers` manages status without returning the key; `POST /api/outreach/leads/:id/enrich` runs Hunter.io domain search only on explicit click, ranks decision makers first, rejects placeholders/free inboxes and logs an `enrichment.searched` activity. Hunter.io charges your own Hunter plan credits; ConvoCX adds no markup or automatic calls.

### Free inboxes kept + optional paid mailbox-level check (follow-up)

- Free consumer inboxes (Gmail, Yahoo, Outlook, iCloud, Proton and similar) are no longer dropped from website research or legacy research display. Many genuine small businesses and prospects buying custom email services publish a free address, so they stay as valid contact candidates after company-domain emails and are labelled "free inbox" in the lead dialog. Placeholder, malformed, testimonial/review and disposable addresses are still excluded. Verification shows free inbox status without blocking approval or sending.
- Free verification still checks syntax, placeholders, disposable domains, role inboxes and DNS MX only. It does not probe the specific mailbox.
- Optional paid mailbox-level check: `POST /api/outreach/leads/:id/verify-mailbox` uses the workspace's own Hunter.io Email Verifier API key and credits, only on explicit click. It maps deliverable, undeliverable/bounce, catch-all/risky and free-inbox results into the lead email status/note (invalid blocks approval/sending; catch-all stays unknown/risky) and logs an `email.mailbox_verified` activity. Locally invalid or missing emails are rejected before spending provider credits. Direct SMTP probing from ConvoCX servers is intentionally not used because it risks IP reputation and gives unreliable catch-all results.

### Optional Listclean mailbox verification provider

- Workspace admins can connect and enable Listclean (`listclean` in the encrypted `growth_providers` setting) alongside or instead of Hunter.io. Provider status returns both independently; keys are encrypted with `ENCRYPTION_KEY`, masked to the last four characters, and removable without affecting the other provider.
- `POST /api/outreach/leads/:id/verify-mailbox` accepts an optional `provider` (`hunter` or `listclean`). When omitted it uses the only enabled provider, preferring Hunter.io if both are enabled. Listclean calls `GET https://api.listclean.xyz/v1/verify/email/{email}` with the workspace's own key in `X-Auth-Token`. Clean maps to valid/role_based, dirty/disposable/no-MX maps to invalid (blocks approval/sending), unknown/error stays unknown/risky. Locally invalid or missing emails are rejected before spending provider credits. Activity log records `email.mailbox_verified` with the provider.
- Growth → Playbook has a separate Paid mailbox verification (Listclean) card with key input, enable toggle, save/remove, status pill, pricing link and cost notes. Lead dialog shows a provider selector when both providers are enabled, uses Listclean by default when both are enabled, and only exposes providers that are configured and enabled. Hunter remains the only contact-search provider.
- Listclean credits are pay as you go and never expire according to Listclean; ConvoCX adds no markup, stores no provider billing, and no calls run automatically. Workspaces can use one provider at a time or configure both and choose per check.

### Bounce suppression, deliverability analytics and remaining Growth work

- Inbound bounce/DSN emails (mailer-daemon/postmaster or clear bounce subjects) are parsed for failed recipient, hard/soft type and reason. Hard bounces mark the lead bounced and email invalid, skip remaining drafts, suppress the address (`source=inbound_bounce`, reason `hard_bounce`) and block further sends/scheduling/research. Soft bounces are logged and recorded on the lead without suppressing or stopping the sequence. See `docs/REMAINING_WORK.md`.
- Growth Insights now shows pipeline bounce counts/rate, safety hard/soft bounce stats, a per-campaign deliverability table (reached/replied/bounced/bounce rate), step-level bounces and recent bounce details.
- Multi-mailbox rotation/warm-up: campaigns can select up to 10 connected mailboxes in the schedule dialog with per-mailbox warm-up start/step/max. First-touch sends pick the least-used eligible mailbox; capped mailboxes wait; follow-ups stay on the thread mailbox. Migration `066_outreach_mailbox_rotation_warmup.sql`.
- A/B Email 1 subject tests, OpenStreetMap lead discovery and Listclean bulk cleaning (10 unsent leads per click) are now shipped. Still open in Growth: A/B body/sequence tests, additional discovery providers, async Listclean batch uploads, and deeper time/mailbox deliverability views.

### Workspace-configured discovery providers

Admins can save their own encrypted keys per workspace for Google Places, Foursquare Places, Apollo.io, Brave Search and Companies House in Growth → Playbook → Discovery providers. Super-admin server env keys act as optional fallbacks. OpenStreetMap remains free with no key. The import dialog provider selector only enables configured sources; Companies House returns registered UK companies without websites/emails, while Brave filters directory/social hosts.

### Platform fallback discovery keys

Super admin can configure encrypted platform fallback keys in Admin Console → Discovery providers. Resolution order is workspace key, platform key, then server env key. Platform fallback requires the `managed_discovery` plan feature and is metered per workspace monthly in `discovery_usage`; Growth card shows used/limit searches, and managed searches are audit logged. Workspace keys are always first and do not consume platform quota.

### Soft-bounce pause and deeper deliverability views

Soft bounces are counted per lead in a rolling 14-day window. A third soft bounce pauses the sequence (drafts skipped, send/research blocked with `OUTREACH_LEAD_PAUSED`, no suppression) and shows a notice; updating the email resets bounce state. Insights adds 14-day daily trends and top recipient-domain deliverability tables alongside 7d/30d, mailbox, campaign and A/B views.
