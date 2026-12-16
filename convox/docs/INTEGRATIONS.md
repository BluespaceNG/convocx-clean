# Apps (workspace integrations) + platform OAuth registry — Shopify, WooCommerce, Paystack…

Date: 2026-12-15 · Supersedes the old global (super-admin-only) integrations config.

## Who sees what (Apps vs Services)

- **Apps** (workspace admins): the per-workspace catalogue. Connect *this
  workspace's own* Shopify store / Slack workspace / Paystack account —
  one-click where the provider supports OAuth, webhook-only where it
  doesn't. Plan-gated (`integrations` feature, Growth+). Workspace users
  never see platform credentials.
- **Services** (super admins only): the platform registry. Each OAuth
  provider app is registered **once** here (Integrations OAuth apps card):
  Shopify/Slack/WordPress/Zoho client ID+secret, Google Translate/OpenAI
  API keys. Saving writes `integration.<provider>` into `platform_settings`
  — the same DB-backed settings store as channel OAuth, which **takes
  precedence over env vars** (`SHOPIFY_CLIENT_ID`, `SLACK_CLIENT_ID`,
  `WORDPRESS_CLIENT_ID`, `ZOHO_CLIENT_ID`, `GOOGLE_TRANSLATE_API_KEY`,
  `OPENAI_API_KEY` also work as fallback). UI saves need no server-file
  edits and no restart; env vars are the ops-only alternative.

## The model (why it changed)

Integrations used to be **one platform-wide config**: a single webhook URL and
deliveries log shared by every workspace, editable only by super admins, with
events from all tenants mixed together. That is wrong for business apps: a
shop's Shopify store or Paystack account belongs to **one** workspace.

Now there are two levels, like Mixpost's service model:

1. **Platform level (super admin, once):** register the provider's OAuth app
   in the provider developer portal and paste its client id/secret into
   **Integrations → “Platform OAuth apps”** (super-admin section, stored in
   `platform_settings.integration.<provider>`). Only where a provider offers
   merchant OAuth (today: **Shopify**).
2. **Workspace level (workspace admin):** connect *this workspace's own*
   store/account. **No workspace ever has to type a provider secret where the
   provider offers a connect flow:**
   - **Shopify — one-click OAuth** (platform app above). The store owner
     approves; ConvoCX stores the per-workspace token encrypted and registers
     order webhooks. Manual Admin-API-token paste remains only as a fallback
     (hidden when one-click is configured).
   - **WooCommerce — one-click via its built-in app-auth endpoint**
     (`/wc-auth/v1/authorize`, no platform registration needed). Enter the
     store URL, approve ConvoCX in your own WP admin, and WooCommerce
     generates a scoped read/write key pair delivered straight to ConvoCX —
     the merchant never sees or types a key. Webhooks register automatically.
     Manual key-pair paste is the fallback.
   - **Paystack / Flutterwave / Monnify — webhook-only connect.** These
     providers offer no merchant OAuth/"connect your account" flow (Paystack
     Connect is for platforms onboarding *sub*-merchants, not account
     linking), so we don't ask for keys at all: click Connect, paste the
     workspace webhook URL into the provider dashboard
     (Flutterwave: Settings → Webhooks). The unguessable per-workspace token
     in the URL scopes events to the workspace.
   - **Paystack (new dashboard, 2026):** Developers → API configuration →
     paste the URL into the Webhook URL field **separately for Test and Live
     modes** (each mode has its own field and its own events; delivery
     history/resend live under Developers → Webhooks). Signature verification
     has also changed: Paystack now signs with a dedicated **webhook signing
     secret** (`whsec_…`, Developers → API configuration → Webhook signing
     secrets; header `Paystack-Signature: t=…,v1=<kid>:<hex>`, HMAC-SHA512 of
     `t.rawBody`, 300s tolerance — implemented in `verifyPaystackSignedHeader`).
     The legacy `x-paystack-signature` (HMAC-SHA512 with the secret key) is
     still verified when only a secret key is stored; either secret is
     optional for webhook-only connect. The signing secret can only verify
     webhooks — it cannot move money or call APIs — so it is the
     least-privilege credential to share, unlike a full secret key.

   Manual credentials, where used, are AES-encrypted at rest, write-only
   (the API never returns them again), scoped to that workspace, and deleted
   on disconnect — revoke in the provider dashboard any time to cut access
   instantly.

## Entitlements

- **Who:** workspace admins (`settings.manage` permission). Agents see the
  page read-only status is not offered — the nav item is admin-only.
- **Plan:** the `integrations` feature gates connecting. Included on
  **Growth, Business and Unlimited** by default (super admins can toggle it
  per tier / per workspace in Enterprise → Plan features). Starter workspaces
  get `403 FEATURE_NOT_INCLUDED` with an upgrade message; the UI shows the
  same notice and disables Connect.

## Data & identity linking

- `workspace_integrations` (migration 045): one row per (account, provider);
  credentials AES-encrypted (`encryptCredentials`), non-secrets in `config`,
  `webhook_token` (unguessable UUID) in the ingest URL:
  `POST /api/webhooks/integrations/<provider>/<token>`.
- Signature verification: Paystack HMAC-SHA512 (`x-paystack-signature`),
  Shopify HMAC-SHA256 (platform app secret), WooCommerce HMAC-SHA256
  (consumer secret) — invalid signatures are 401s, never stored.
- `integration_events` now carry `account_id`, `connection_id`,
  `event_type`, and the matched **contact_id**: on ingest, the customer
  (email/phone/name — extracted per provider shape) is matched to an existing
  ConvoCX contact in that workspace by email then phone, or created, with a
  `contact_identities` row (`<provider>:<order/payment ref>`). So “customer
  234 in Shopify” and “the person chatting on WhatsApp” are one record.
- The legacy unscoped endpoint (`/api/webhooks/integrations/<provider>`)
  still accepts deliveries (account NULL) for old URLs, but its events log is
  super-admin-only now — workspace users never see other tenants' traffic.

## Shopify one-click setup (super admin, once)

1. [Shopify Partner Dashboard](https://partners.shopify.com) → create an app
   (or use an existing custom-distribution app) → **API credentials**: note
   Client ID + Client secret.
2. App URLs → **Redirect URL**: `https://<host>/api/integrations/shopify/callback`
   (register the staging, inbox and prod hosts you serve).
3. Scopes requested by ConvoCX: `read_orders,read_customers,read_fulfillments`.
4. Paste Client ID/Secret in **Integrations → Platform OAuth apps** (super
   admin) and save. Workspace admins then see **Connect with Shopify
   (one-click)** on the Shopify card: enter `xxx.myshopify.com`, approve in
   Shopify, done — webhooks `orders/create`, `orders/updated`,
   `refunds/create` are registered automatically.

## Not done / honest limits

- Paystack/Flutterwave/Monnify have no public merchant-OAuth marketplace to
  build one-click on; key paste + webhook URL is the provider's intended
  integration surface.
- Event handling is record-and-link: order/payment events show in the
  Integrations dialog deliveries log and attach to contacts, but do not yet
  auto-create conversations or send proactive WhatsApp template messages.
  That is the next layer (event → automation rule actions).

## Batch 2 (2026-12-15): Slack, WordPress, Stripe, OpenAI, Translate, Dialogflow, Zoho, RealtimeKit

Modelled on Chatwoot's integration catalogue (learn-only). Same two-level
pattern: super admin registers the platform app once (`integration.<p>` in
platform_settings, Integrations → Platform OAuth apps); workspaces connect
their own account one-click or webhook-only. Plan gate unchanged
(`integrations` feature).

| Provider | Connect flow | What ConvoCX does with it today |
|---|---|---|
| Slack | OAuth v2 one-click (scopes `chat:write,incoming-webhook`) | Stores bot token + incoming-webhook URL encrypted; **Send test message** proves the pipe. New-conversation notifications to the channel are the next wiring step. |
| WordPress | WordPress.com OAuth one-click (Jetpack sites) | Verifies + stores the owned site (id/domain from `/wpcom/v2/me/sites`). Chat widget itself still embeds via snippet (same as Chatwoot's WP plugin outcome). |
| Stripe | Webhook-only (no keys) + optional `whsec_` signing secret | Signature-verified ingest (`Stripe-Signature` t/v1, 300s tolerance); events land on matched contacts. Add destination in Stripe → Developers → Webhooks. |
| OpenAI | Workspace API key (or platform fallback key) | **Test connection** validates the key (`/v1/models`). Reply-assist endpoints keep their own AI config today; a workspace key can drive them in a follow-up. |
| Google Translate | Enable + target language (platform API key) | `POST /api/integrations/google-translate/translate` (Translation API v2) — the endpoint Chatwoot-style auto-translate UI will call. |
| Dialogflow | Service-account JSON paste (encrypted) + project ID | `POST /api/integrations/dialogflow/detect` does SA JWT → token exchange → `sessions.detectIntent` (no Google SDK dependency). Agent-side auto-reply wiring is the follow-up. |
| Zoho CRM | OAuth web-server flow (offline access, read scopes) | Stores access+refresh tokens per workspace (data-centre aware); CRM record sync is the follow-up step after connect. |
| Cloudflare RealtimeKit | Enable (platform env, no workspace secret) | See [REALTIMEKIT.md](REALTIMEKIT.md) — video/screen-share broker. |

Platform setup per provider: Slack app (api.slack.com → OAuth & Permissions →
redirect URL + bot scopes), WordPress.com app (developer.wordpress.com →
redirect URL), Zoho client (api-console.zoho.com → Server-based app,
multi-DC, redirect URL), Google Translate API key (Google Cloud →
Translation API enabled), Stripe nothing (webhook-only), Dialogflow nothing
platform-side (workspace SA), OpenAI nothing platform-side (workspace key).

## Admin-configured one-click (2026-12-16)

Workspace users should not configure provider keys. Super admins register
each OAuth app ONCE under **Services → Platform OAuth apps** (already:
Shopify, Slack, WordPress.com, Zoho CRM, **Stripe Connect**, plus platform
keys Google Translate / OpenAI and **Cloudflare RealtimeKit** config —
account id, API token, app id, preset names). Saves land in
`platform_settings.integration.<id>` (DB wins over env vars:
`SHOPIFY_CLIENT_ID`, `SLACK_CLIENT_ID`, `WORDPRESS_CLIENT_ID`,
`ZOHO_CLIENT_ID`, `STRIPE_CLIENT_ID`, `GOOGLE_TRANSLATE_API_KEY`,
`OPENAI_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`/`CLOUDFLARE_API_TOKEN`/
`REALTIMEKIT_APP_ID`).

Then in **Apps** workspace admins see:
- **OAuth providers** (Shopify, Slack, WordPress, Zoho, Stripe): just a
  one-click Connect button. If the admin hasn't configured the platform
  app yet, the dialog shows an honest "ask your admin" notice instead of
  key fields. No secrets are ever requested for these.
- **Stripe Connect OAuth**: scope `read_only`; the callback auto-registers
  the workspace webhook endpoint via the Stripe API and stores the
  returned `whsec_` secret — zero manual setup (webhook-only connect
  remains as a fallback without linking a Stripe account).
- **WooCommerce**: one-click store authorization (store URL only); manual
  key pair hidden under "Advanced — optional verification / manual
  fallback".
- **OpenAI**: if the admin set the platform key, just Enable (no key
  field); otherwise the workspace's own key (OpenAI has no OAuth here).
- **Google Translate**: target language + Enable only (platform key used).
- **Dialogflow**: service-account JSON per workspace (no one-click OAuth).
- **Paystack/Flutterwave/Monnify/Custom**: Connect webhook-only with no
  keys; optional signature secrets live under Advanced.
- **RealtimeKit**: Enable, once the admin configured it in Services.
