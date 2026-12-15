# Integrations — per-workspace connections (Shopify, WooCommerce, Paystack…)

Date: 2026-12-15 · Supersedes the old global (super-admin-only) integrations config.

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
   store/account. With a platform app configured this is **one-click**
   (Shopify asks the store owner to approve; ConvoCX receives a per-workspace
   token, stores it encrypted, and registers order webhooks automatically).
   Without one — or where the provider has no merchant OAuth — the admin
   pastes the workspace's own credentials (still per-workspace, encrypted):
   - **WooCommerce** (self-hosted): WP-admin REST API key pair. No central
     OAuth exists for self-hosted stores, so a one-time paste is unavoidable;
     ConvoCX then registers `order.created/updated` + `refund.created`
     webhooks with the store itself.
   - **Paystack / Flutterwave / Monnify:** account secret keys (used to verify
     webhook signatures). The admin points the provider webhook at the
     workspace-unique URL shown in the dialog — copy/paste of a URL, not keys,
     is the only manual step left.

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
