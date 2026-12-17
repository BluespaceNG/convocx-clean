# Cloudflare RealtimeKit — video calls & screen sharing in the inbox

Date: 2026-12-15 · PR-B (`feat/realtimekit-calls`)

## Can RealtimeKit do screen sharing? — Yes (web)

RealtimeKit meetings include audio, video, chat and **screen sharing**:
`meeting.self.enableScreenShare()` in the core SDK, and the prebuilt
`rtk-meeting` UI exposes a screen-share toggle in its control bar when the
participant's **preset** allows it. The browser's `getDisplayMedia` picker
lets the sharer choose a window/tab/monitor. Caveats: iOS Safari cannot
share a screen from the web (Apple requires a native Broadcast Upload
Extension); desktop Chrome/Edge/Firefox work. Presets decide who may share —
configure them in the RealtimeKit dashboard (or Presets API).

## How ConvoCX uses it

RealtimeKit is a *broker + join* integration (no SDK bundle in our apps):

1. **Agent** clicks **Video call** in a website-chat thread →
   `POST /api/conversations/:id/video` creates the meeting once (Cloudflare
   REST `POST /accounts/{id}/realtime/kit/{app}/meetings`), stores
   `metadata.videoMeeting`, enables `allowScreenShare` for the visitor, adds
   the agent as host-preset participant, and returns `{meetingId, authToken}`.
2. **Customer** sees **🎥 Join video call** in the widget (appears when a
   meeting exists — via the same poll that delivers agent replies) →
   `POST /api/widget/join-video` (visitor-token auth) adds them as
   participant-preset and returns their token; the widget opens the join
   page in a new tab.
3. **Join UI** is Cloudflare's prebuilt `rtk-meeting` web component loaded
   from CDN inside a sandboxed iframe (agent) / blob page (widget) —
   `src/widget/joinHtml.ts`. Mic/camera/screenshare controls live in that UI.
4. The agent also has the per-conversation **Allow screen sharing** toggle
   (thread header) which gates the visitor side even before a meeting starts.

Until configured, endpoints honestly return `503 REALTIMEKIT_NOT_CONFIGURED`
and the agent button explains why.

## Platform setup (super admin, once)

1. [Cloudflare dashboard](https://dash.cloudflare.com) → **Realtime → Kit**:
   create an app; note **Account ID** + **App ID** (dashboard realtime-kit page).
2. **Presets**: use the dashboard defaults or create `group_call_host` /
   `group_call_participant` (names configurable via env) with screenshare,
   camera, mic and chat enabled for both roles as desired.
3. **API token**: Cloudflare → My Profile → API Tokens → Create with
   **Realtime** (or Realtime Admin) permission scoped to the account.
4. Set env on staging/prod `.env` files (compose passthrough added):
   `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `REALTIMEKIT_APP_ID`,
   optionally `REALTIMEKIT_PRESET_HOST` / `REALTIMEKIT_PRESET_PARTICIPANT`.
5. Restart backend. Test: open any website-chat conversation → Video call →
   allow camera/mic → share screen from the meeting controls.

## Incoming call requests + dialpad

- **Visitor** can click **📞 Request a call** in the widget
  (`POST /api/widget/request-call`). ConvoCX creates/reuses the RealtimeKit
  meeting, records a ringing `callRequest` message and notifies the inbox live.
- **Agent** sees an **Incoming RealtimeKit call request** banner in the website
  conversation with **Answer call** (joins the RealtimeKit meeting) and
  **Decline** (`POST /api/conversations/:id/call-request`).
- **Phone & QA → Dialpad** offers two modes:
  - **Business phone** — outbound PSTN call through Twilio
    (`POST /api/phone/calls/outbound`).
  - **Cloudflare RealtimeKit** — creates an instant outbound meeting
    (`POST /api/phone/realtimekit/dial`) and opens the RealtimeKit join UI with
    camera, microphone and screen sharing.
- Both RealtimeKit flows reuse the prebuilt `rtk-meeting` join HTML and the
  same account/app credentials configured in Services → Platform apps.

## Workspace gating

Video endpoints are workspace-scoped and authenticated; the visitor side is
visitor-token scoped to one conversation. The `integrations` plan feature
is **not** enforced on the agent video button today (it is a channel
capability, like WhatsApp voice calling) — say the word if it should be
plan-gated like connectable integrations.

## Cost / limits (verify before scaling)

RealtimeKit bills per participant-minute (see Cloudflare Realtime pricing);
meetings are reusable rooms (no hard start/end), participant tokens are
valid up to 100 days by default. Recordings/livestreams are separate
RealtimeKit features and are not wired up — calls are live-only.

## How to test (staging)

1. **Cloudflare setup (once):** dash.cloudflare.com → Realtime → Kit → Create
   an app; note Account ID + App ID. API Tokens → create token with
   **Realtime** permission. Presets: use dashboard defaults or create
   `group_call_host` / `group_call_participant` with camera, mic,
   **screen sharing** and chat enabled (preset names are env-configurable).
2. **Server env** (staging `.env.staging`, then restart backend):
   `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `REALTIMEKIT_APP_ID`.
   Quick check: Apps page (integrations list) reports
   `platformOauth.realtimekit: true`, and the agent Video button no longer
   says “not configured”.
3. **Agent side:** open a **website-chat** conversation in the inbox →
   **Video call** (top-right cluster) → allow camera/mic in the setup
   screen → you’re in the meeting. Click the screen-share button in the
   meeting control bar to share your screen.
4. **Customer side:** on the test site (new snippet), open the widget, send
   any message, wait for the agent — **🎥 Join video call** appears in the
   widget actions → join → allow camera/mic → both sides see/hear each
   other; either side can start screen sharing from the control bar.
5. **Troubleshooting:** preset-not-found errors name the preset (fix env
   names to match your dashboard); black video usually = camera permission
   denied or a preset with video disabled; no Join button = agent hasn’t
   started a call yet (meeting must exist first). iOS Safari cannot share
   the screen from the web — use desktop Chrome/Edge/Firefox to test sharing.
