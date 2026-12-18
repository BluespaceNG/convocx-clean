# Phone, QA & AI — admin setup guide

This guide covers everything an admin needs to turn on the business phone,
call QA, AI memories and the consolidated **AI** workspace.

## 1. Telephony (Twilio Programmable Voice)

Set these server environment variables on the target container and restart the
backend:

```env
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

Optional: workspace-level OpenAI integrations or `OPENAI_API_KEY` (below) are
needed for recording transcription with Whisper and AI call summaries. Without
an OpenAI key, call summaries fall back to a deterministic rules summary.

### Add a business number

1. Sign in as a **Workspace Admin** (or a custom role with `phone.manage`).
2. Open **Phone & QA → Add number**.
3. Enter the Twilio number, a friendly name and the forwarding/agent phone.
   Outbound calls and cold transfers need a forwarding number; inbound calls
   without one go to voicemail.
4. Copy the provider webhook URLs shown on the number card into Twilio:
   - **Voice webhook** → `https://<your-domain>/api/phone/webhooks/twilio/voice` (HTTP POST)
   - **Status callback** → `…/twilio/status`
   - **Recording status callback** → `…/twilio/recording`
   - **Transcription callback** → `…/twilio/transcription` (optional)

Twilio signature validation is enforced whenever `TWILIO_AUTH_TOKEN` is set.
If either Twilio variable is missing, outbound calls and cold transfer return
`PHONE_PROVIDER_NOT_CONFIGURED`; the number can still be logged manually.

### Ongoing calls with business context

The Phone & QA dashboard polls `/api/phone/active-calls` every 10 seconds.
For every `ringing` / `in_progress` call it automatically shows:

- inbound/outbound direction, caller/called number, queue and agent;
- the CRM contact (lifecycle stage, lead source, owner) and linked company;
- historical stats: past calls, missed calls, conversations, open tasks, avg QA;
- recent calls (with AI summary), recent conversations (with last message),
  open tasks, learned AI memories and connected-app records (orders/payments).

No extra setup is needed — context is resolved from the call's `contact_id`,
which webhooks and outbound calls create/link automatically for the phone
number's workspace.

## 2. Roles & QA permissions

Migration `055_qa_role_rls_privacy.sql` adds the **QA Reviewer** workspace role
and three permissions:

| Role | Phone & QA access | QA queue / scorecards / submit review | Outbound / transfer / numbers | Inbox / billing |
|---|---|---|---|---|
| Agent | Own calls + recordings + transcripts | No — sees **own score + coaching note only** | No | Yes (existing) |
| QA Reviewer | All workspace calls | Yes | No | No — QA workspace only |
| Workspace Admin | All workspace calls | Yes | Yes | Yes |

- Invite or add a user as **QA Reviewer** from **Teams → Invite member / Add user**
  or change an existing member's role in **Edit member**.
- QA Reviewers land on Phone & QA and only see Phone & QA, Notifications, Help
  and the AllPost back-link. The shell routes them away from other pages.
- Agents see the **My QA** tab (score and note only). The backend strips
  scorecard criteria, reviewer identity and draft reviews from agent responses,
  and returns `403` for scorecard/review management.
- The QA review form lives on the **QA Reviews** tab (not inside the Call Log
  call detail). The Call Log shows a read-only latest score + note with a
  shortcut into QA Reviews for authorised reviewers.
- Custom roles can be granted `qa.review`, `phone.view` and `phone.manage`
  in the RBAC matrix to tailor access further.

## 3. AI workspace

Navigation consolidates AI into one **AI** hub with four tabs:

1. **Assistant** — auto-reply switch, per-channel toggles, memory/KB grounding.
2. **Brand Voice** — identity, audience, tone, example responses and test.
3. **Memories** — inspect/add/delete learned customer memories and learn from
   chats or call transcripts.
4. **Usage** — token-mode AI usage ledger (feature, model, tokens, credits).

Storage keys remain separate (`workspace_settings.aiAssistant` and
`workspace_settings.brandvoice`), so existing API consumers and workspaces keep
working.

### Enable real AI replies/transcription

- Connect OpenAI per workspace in **Apps → Integrations** (stored encrypted), or
  set a platform key in **Services**, or fall back to `OPENAI_API_KEY`.
- Without a key the assistant still works in rules mode: knowledge-base grounded
  auto-replies, rules call summaries, and heuristic memory extraction.
- Auto-replies respect the workspace plan feature `ai_assist` and monthly AI
  credits (token mode). Call recordings are transcribed only when an AI key is
  available; otherwise paste/upload a transcript and save it.
- Transcript saving and call summarising learn memories from the call into the
  contact's memory set (deduplicated by content hash).

## 4. Privacy & retention

- **Recording playback audit** — every `/api/phone/calls/:id/recording` playback
  writes a `phone.recording.playback` entry to the workspace audit log (who,
  which call, when, IP/user-agent). Playback is authenticated and scoped to the
  call's agent unless the caller is a QA Reviewer/Admin.
- **Retention** — call history defaults to **365 days**. Admins can inspect and
  change the window and purge expired calls (recordings, transcripts, summaries,
  QA reviews cascade; AI memories keep their content with `call_id` nulled):

  ```bash
  GET   /api/phone/retention
  PATCH /api/phone/retention   { "retentionDays": 90 }
  POST  /api/phone/retention/purge
  ```

  Both mutations write `phone.retention.*` audit entries. Schedule a periodic
  purge from cron or run it manually after reviewing retention requirements.
- **Database defence-in-depth** — migration 055 enables row-level security on
  `phone_numbers`, `calls`, `call_recordings`, `call_transcripts`,
  `call_summaries`, `qa_scorecards`, `qa_reviews` and `ai_memories` with tenant
  policies (`app_tenant_visible(workspace_id)` or super-admin). Application
  queries already scope by `account_id` + `workspace_id`.
- **Role least privilege** — agents can only view/listen to their own calls.
  QA Reviewers can view all calls but cannot manage numbers, start outbound
  calls or transfer live calls. Agents can cold-transfer their **own** live
  call from the Call Log. Only admins (or `phone.manage` custom roles) can
  mutate business numbers.




## 4e. QA scorecard criteria, calendar links & agent CSAT toggle

- **Company-defined QA criteria** — `Phone & QA → QA Reviews → Scorecards` now has a full criteria editor (create or Edit): criterion name, point cap and optional guidance describing what good looks like. The active/selected scorecard controls the AI reviewer: the prompt includes each criterion and its guidance, and the UI sends the selected scorecard when running AI review on a call or on pending calls. Per-call AI reviews store reasons for every criterion.
- **CSAT visibility for agents** — admins can turn on **Let agents see CSAT in Reports** in CSAT survey settings. The flag is stored in workspace settings (`csat.visibleToAgents`) and returned by `/api/auth/me` as `csatVisibleToAgents`. Agents then see the CSAT snapshot in Reports without survey settings; QA Reviewers and admins always see CSAT.
- **Booking emails include calendar links** — meeting confirmation/reschedule emails now include clickable Google Calendar, Outlook Calendar and `.ics` download links (same UID/sequence as the attachment), alongside the reschedule/manage link.
- **Manual booking respects availability** — `Book meeting` from a conversation or live call (and rescheduling a meeting) checks global/agent calendar blocks, overlapping scheduled meetings for the assigned agent, and the agent's booking-link working days/hours. Conflicts return clear 409/422 messages.
- **Dark mode persistence** — the top-nav light/dark toggle is stored in browser local storage (`convox_theme_mode`) so refresh keeps the chosen mode; workspace default appearance still applies when the user has not made an explicit choice.
- **Full-width pages** — all page shells use the available right-side space (no 1080/1100px cap), while Notifications/CSAT and Phone dashboard keep balanced two-column layouts on wide screens.

## 4d. AI QA review, playback speed & role visibility

- **AI QA reviewer** — `POST /api/phone/calls/:id/ai-review` scores a call against the active scorecard and returns a reason for every criterion plus an overall reason. `POST /api/phone/qa/ai-review` reviews up to 5 recent calls with transcripts in one batch. It uses OpenAI when configured and the workspace has AI credits; otherwise it falls back to transparent transcript rules. Recent human reviews on the same scorecard are passed as calibration examples (few-shot), so the review follows the team's standards without a separate training job.
- **Human re-review** — routine calls are scored automatically; calls are flagged for human re-review when confidence is low, the transcript is very short, the score is low, or sensitive topics appear (refund, legal, complaint, cancellation, escalation and similar). Flagged AI reviews stay in the QA queue until a human scores the call. The detail and queue show AI confidence, the overall reason and an expandable reason per criterion.
- **Playback speed** — recording players in Call Log and QA Reviews have 1x, 1.25x, 1.5x and 2x speed buttons.
- **QA Reviewer focus** — QA Reviewers no longer see the Dialpad or Add number controls. They can open Notifications and Reports & CSAT; CSAT is hidden from agents, and QA Reviewers see only the CSAT snapshot (no conversation analytics and no survey settings). Admins keep CSAT settings and full Reports.
- **Book a meeting while chatting or on a call** — conversations have a **Book meeting** action, and each live call has **Book follow-up**. Both create a Growth calendar meeting linked to the conversation/contact. The backend accepts `conversationId` on `POST /api/outreach/meetings` and resolves the contact/lead when available.
- **Email replies** — custom IMAP polling now fetches messages with the correct UID option and re-scans a small window behind the cursor, so replies are not skipped after a parse failure or cursor advance. Message bubbles preserve line breaks with `white-space: pre-wrap`, matching the email's paragraphs.
- **Plans** — Enterprise Unlimited workspaces no longer show trial countdowns or subscription cancel/downgrade controls. Trial counts and warnings apply only to Starter workspaces.

## 4c. Softphone launch, QA performance & listen-and-grade

- **In-app softphone launch** — phone numbers on the Contact preview and
  Growth meeting prep open the Phone & QA dialpad prefilled instead of `tel:`
  links (which triggered the desktop OS app chooser). The dialpad still dials
  through the business number's Twilio forwarding leg when Twilio is configured.
- **QA performance aggregate** — the QA Reviews tab shows `GET /api/phone/qa/aggregate?days=7|30|90`
  totals (reviews, average score, calls awaiting review) plus per-agent scores
  and per-criterion bars. Agents still only see My QA scores/notes.
- **Listen and grade** — selecting a call from the QA queue loads its
  recording automatically so reviewers can listen while scoring; saving a
  review advances to the next queued call.
- **Reports** — `/api/reports/summary` includes per-agent and per-team
  conversation/resolution rollups; Reports lets you switch grouping and sort by
  agent/team name, conversations, open, resolved or resolution rate.
- **Apps vs Services** — platform services configured once by a super admin
  (Google Translate, Cloudflare RealtimeKit) live in Services, not in the
  workspace Apps catalogue.

## 4b. Calling UX (WhatsApp, RealtimeKit, dialpad)

- **WhatsApp calling** — in any WhatsApp conversation, the **WhatsApp call**
  action initiates an outbound call (`POST /api/channels/oauth/whatsapp/:id/calls`).
  Incoming ringing calls show a rich Answer/Reject banner; active/outgoing calls
  show a live call dock with a running timer, Mute/Unmute and End call controls.
  Requires the `whatsapp_calls` plan add-on and Meta calling approval.
- **Cloudflare RealtimeKit** — website widget visitors can **📞 Request a call**;
  agents get an incoming call-request banner with **Answer call** (joins the
  meeting with camera/mic/screen sharing) and **Decline**. The Phone & QA
  **Dialpad** supports both business-phone outbound calls and instant
  RealtimeKit outbound meetings. Configure RealtimeKit under
  **Services → Platform apps → Cloudflare RealtimeKit** (see
  [REALTIMEKIT.md](./REALTIMEKIT.md)).
- **Lead platforms** — see [LEADS_INTEGRATIONS.md](./LEADS_INTEGRATIONS.md) for
  Facebook/Instagram Lead Ads, LinkedIn, Google Ads, TikTok and website lead
  capture webhooks.

## 5. Channels & WhatsApp calling

- **Add channel** always lists **WhatsApp** and **Phone / Voice** tiles.
  WhatsApp remains visible before Embedded Signup is configured; choosing it
  shows an honest setup note instead of hiding the tile. Phone / Voice opens the
  Phone & QA workspace.
- WhatsApp voice calling requires Meta approvals and the per-plan
  `whatsapp_calls` add-on — see [WHATSAPP-CALLING.md](./WHATSAPP-CALLING.md).

## 6. Verification checklist

- [ ] `GET /api/health/live` and `/api/health/ready` return 200.
- [ ] Twilio test call appears in Call Log; recording loads with audit entry.
- [ ] Active demo call shows Ongoing calls panel with contact/company/history.
- [ ] QA Reviewer can open QA Reviews, select a call, submit a scorecard review.
- [ ] Agent sees **My QA** with only score + note; scorecards/review form hidden.
- [ ] AI hub tabs load Assistant, Brand Voice, Memories and Usage.
- [ ] Add channel shows WhatsApp + Phone / Voice; Phone opens `#/phone`.
- [ ] Retention GET/PATCH/PURGE work for admin and return 403 for QA/agent.
