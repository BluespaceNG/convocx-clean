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

## Offline capture

When the visitor's browser is offline (or a send fails), outbound messages are
queued in `localStorage` (keyed per site key) and auto-flushed in order when
connectivity returns. The status bar shows the queue state.

## Backend API

| Endpoint | Purpose |
|---|---|
| `POST /api/widget/messages` | Ingest a visitor message (site key in body). |
| `GET /api/widget/config?siteKey=...` | Public branding config (title/greeting/accent). |

Both are public and CORS-permissive (the widget is embeddable anywhere); the
site key scopes writes to the owning workspace only.

## Demo

`/widget-demo.html` (served from `dist/widget-demo.html`) embeds the widget;
pass `?siteKey=YOUR_KEY` to exercise a real channel.