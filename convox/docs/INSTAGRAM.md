# Instagram — two supported API setups (via Facebook Page + standalone)

Date: 2026-12-16. ConvoCX supports **both** official Meta Instagram API
configurations:

| Setup | Login | Facebook Page needed? | API host | Channel source |
|---|---|---|---|---|
| **Instagram API with Facebook Login** ("Instagram (via Facebook)") | Facebook credentials | Yes — professional account linked to a Page | `graph.facebook.com` | `routes/metaOAuth.ts` |
| **Instagram API with Instagram Login** ("Instagram (standalone)") | Instagram credentials | No | `graph.instagram.com` | `routes/instagramOAuth.ts` + `services/instagramLogin.ts` |

Both create native channels with `platform = 'instagram'` (so the inbox,
reports, CSAT and automations treat them uniformly) and are distinguished by
`platform_metadata.connectionMethod` (`facebook_page` vs `instagram_login`)
and credentials (`instagramLogin: 'true'`). The Channels card shows a
"Via Facebook Page" / "Standalone (Instagram Login)" chip.

## 1. Instagram via Facebook Page (existing)

- Scopes on the Meta app: `instagram_basic`, `instagram_manage_messages`,
  `instagram_manage_comments`, `instagram_manage_insights`,
  `instagram_content_publish`, `pages_messaging`, plus Page scopes.
- Chrome: Services → **Instagram (via Facebook)** → Meta App ID / App secret;
  the OAuth callback is `/api/channels/oauth/callback`; enable activation.
- Token/model: Page access token; messaging uses `graph.facebook.com` with
  `pageId` (Facebook Page ID) and `instagramPageId` (IG professional account
  ID) in credentials/metadata. Webhook `page`/`instagram` events are matched
  by Page ID or IG account ID.

## 2. Instagram standalone (Instagram API with Instagram Login — new)

Meta App Dashboard setup:
1. App Dashboard → **Instagram → API setup with Instagram login** →
   **Business login settings**: copy **Instagram App ID** and **Instagram App
   Secret**, add redirect URI(s):
   `https://<host>/api/channels/oauth/instagram/callback`
   (staging, inbox preview and prod hosts you serve; exact match, including
   trailing slash if the dashboard adds one).
2. In the same section add allowed webhook fields: `messages`,
   `messaging_postbacks`, `message_reactions`, `messaging_seen` (and
   `comments` if needed). Webhook callback remains
   `https://<host>/api/webhooks/meta` with the existing verify token.
3. Super admin → **Services → Instagram (standalone)**: paste Instagram App
   ID / Instagram App Secret, copy the callback URL shown, tick **OAuth
   active** and **Save provider** (stored as `platform_settings`
   `oauth.instagram_standalone`; env fallbacks `INSTAGRAM_APP_ID` /
   `INSTAGRAM_APP_SECRET`). No server restart needed.
4. Workspace admin → **Channels → Connect account** → **Instagram
   (standalone)** → approve on Instagram's own login page. ConvoCX exchanges
   the code at `api.instagram.com/oauth/access_token`, upgrades to a 60-day
   token via `graph.instagram.com/access_token`, reads `/me`
   (id/username/name/profile_picture_url), stores the per-workspace channel
   and best-effort subscribes the account via
   `POST graph.instagram.com/<ig-id>/subscribed_apps`.

Scopes requested: `instagram_business_basic`,
`instagram_business_manage_messages`, `instagram_business_manage_comments`.
The authorization URL sets `enable_fb_login=false` so only Instagram
credentials are offered.

Runtime differences handled automatically:
- Messages/attachments/reactions to standalone channels use
  `https://graph.instagram.com/{version}/{igId}/messages` with
  `Authorization: Bearer <Instagram User token>`; via-Facebook still uses
  `graph.facebook.com` with the Page token (reactions use the Instagram
  Login `sender_action: react/unreact` + `payload.message_id` shape).
- Out-of-hours auto-replies and CSAT survey delivery pass the same
  `{ standalone: true }` flag; sender profile enrichment uses
  `graph.instagram.com`.
- Webhook signature verification (`X-Hub-Signature-256` on
  `/api/webhooks/meta`) accepts either the Meta app secret (via Facebook
  webhooks) or the Instagram App Secret (Instagram Login webhooks).
- Reconnect re-subscribes via `graph.instagram.com/<ig-id>/subscribed_apps`
  for standalone channels.
- Self-serve translation/automation/CSAT/auto-reply work identically since
  platform remains `instagram`.

Honest limits:
- Instagram Login requires a **professional** (business/creator) account and
  app review/Advanced Access for production traffic; webhooks need the app
  Live and business verification.
- Standalone account tokens expire after 60 days; `refreshInstagramLoginToken`
  helper exists for a future scheduled refresh job (reconnect works today).
- Instagram Login does not support hashtag search (Meta API restriction).
