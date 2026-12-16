# ConvoCX Web Chat Widget — FR-3.2.1

Embeddable, branded chat widget for the unified inbox. Visitors on any page
can start a conversation through a pre-chat form; their messages land in the
workspace's conversation queue (the same table the agent inbox reads) and
appear live in the inbox.

## How it works

- The widget is a self-contained IIFE bundle built with
  `npm run build:widget` → `dist/widget/widget.js` (14 kB, gzip 4.7 kB).
- Styles are isolated in a shadow root, so the widget never collides with the
  host page.
- The **site key** is the authorization: it is generated per Website channel
  and identifies the workspace inbox the widget writes into. Only messages for
  that workspace are accepted.
- The backend ingest is a Postgres `SECURITY DEFINER` function
  (`widget_ingest_message`, migration `016_widget_ingest.sql`) that satisfies
  tenant RLS without ever bypassing it — the conversation + inbound message are
  created under the owning workspace's context.

## Embed snippet

```html
<script src="https://app.convocx.com/widget/widget.js" defer></script>
<script>
  window.ConvoCXWidget && window.ConvoCXWidget.init({
    siteKey: 'YOUR_SITE_KEY',
    apiBase: 'https://app.convocx.com/api', // omit for same-origin /api
    // identityJwt: '...', // optional signed visitor identity (FR-3.2.1)
  });
</script>
```

Options (`WidgetInitConfig`):

| Field | Type | Description |
|---|---|---|
| `siteKey` | string | Required. Widget key from the Website channel. |
| `apiBase` | string | API base. Defaults to `/api`. |
| `identityJwt` | string | Optional signed JWT identifying the visitor; forwarded as `Authorization: Bearer`. |
| `title` | string | Launcher subtitle override. Defaults to channel config. |

## Pre-chat form

On first open the widget shows a pre-chat form (name + email). Email is
required so the workspace can reply. After submit the visitor sees the chat
thread and composer; follow-up messages reuse the same conversation.

## Continue by email

When a visitor chooses **Continue by email** in the widget:

- The workspace mailbox (or platform SMTP when no mailbox is connected) sends the customer the complete public conversation transcript.
- If the workspace has an active connected Email channel (Gmail OAuth or custom IMAP/SMTP), a new email ticket/conversation is opened on that channel, linked to the same CRM contact, and threaded so the customer's reply lands in the unified inbox.
- Realtime sounds: the visitor hears a friendly chime when an agent replies while the widget is closed or the browser tab is in the background, plus a quiet reminder every 3 minutes while unread replies remain unseen.

## Offline capture

When the visitor's browser is offline (or a send fails), outbound messages are
queued in `localStorage` (keyed per site key) and auto-flushed in order when
connectivity returns. The status bar shows the queue state.

## Website channel configuration (Channels → Website → Widget setup)

Opening a Website channel from the Channels page (or creating one via **Add
account → Web chat**) opens the widget setup dialog with:

- **Branding**: header title, greeting, launcher color, a two-button
  launcher-position switch (bottom right / bottom left), and the launcher
  **chat icon** which always uses the approved ConvoCX Chat Bubble mark with
  a default or **inverted** colour style. The settings dialog shows a live
  preview in a right-hand column; the preview is clickable to open the chat.
- The **embed script** has a dedicated **Copy embed script** button.
- **Pre-chat form**: enable/disable, required toggles for name/email/phone and
  arbitrary custom fields (e.g. Customer ID, Order number) — required fields
  are enforced server-side on first message.
- **Embed script**: copy the full `<script>` snippet with this channel's
  **real siteKey** (also opened automatically right after creating the
  channel); live preview iframe included.
- **AI responses** (opt-in, consumes `ai_assist` plan credits; needs a
  workspace OpenAI key, platform fallback key or `OPENAI_API_KEY`):
  - `ai.knowledgeBase` — ground replies in the workspace Knowledge Base
    (articles are also browsable in-widget under **Help articles** regardless
    of AI).
  - `ai.customerRecords` — match the pre-chat PII (email/phone/name/custom
    fields) to the unified CRM contact and include that customer's connected
    app records (WooCommerce products/orders, Paystack/Bachs/Paddle/Stripe
    payments, etc.) in the AI answer.
  - Replies are inserted as outbound messages (sender **AI Assistant**) and
    surface through the normal widget poll. Saved Brand Voice shapes the tone.

Config lives in `channels.platform_metadata` (`widgetTitle`, `greeting`,
`primaryColor`, `widgetPosition`, `widgetLogoVariant`, `preChat`, `ai`) and is returned by `GET /api/widget/config`.

## Backend API

| Endpoint | Purpose |
|---|---|
| `POST /api/widget/messages` | Ingest a visitor message (site key in body). |
| `GET /api/widget/config?siteKey=...` | Public branding + pre-chat + icon + AI flags config. |
| `GET /api/widget/conversation` | Poll visitor conversation (Bearer visitor token). |
| `GET /api/widget/articles?siteKey=...` | Workspace Knowledge Base articles for the widget. |
| `POST /api/widget/messages` | Ingest a visitor message; may trigger an async AI reply when enabled. |

Both are public and CORS-permissive (the widget is embeddable anywhere); the
site key scopes writes to the owning workspace only.

## Demo

`/widget-demo.html` (served from `dist/widget-demo.html`) embeds the widget;
pass `?siteKey=YOUR_KEY` to exercise a real channel.