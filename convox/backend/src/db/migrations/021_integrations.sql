-- 021_integrations.sql — integration webhook deliveries log.
-- Providers configured on the Integrations page (WooCommerce, Shopify,
-- Paystack, Flutterwave, Monnify, custom webhooks) post events to
-- /api/webhooks/integrations/<provider>; every delivery lands here so the
-- UI can show a live deliveries log and operators can debug providers.

CREATE TABLE IF NOT EXISTS integration_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider VARCHAR(40) NOT NULL,
  payload TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS integration_events_provider_idx
  ON integration_events (provider, created_at DESC);
