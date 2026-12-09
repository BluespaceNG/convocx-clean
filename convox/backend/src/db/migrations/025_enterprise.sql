-- 025_enterprise.sql — Enterprise Console: manual receipts (admin-created
-- invoices; Paystack auto-receipts join later) and DB-managed subscription
-- plans (fallback to the built-in PLAN_LIMITS while the table is empty).

CREATE TABLE IF NOT EXISTS enterprise_receipts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID,
  invoice_number VARCHAR(80) NOT NULL,
  plan_label VARCHAR(80),
  amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax NUMERIC(12,2) NOT NULL DEFAULT 0,
  currency VARCHAR(8) NOT NULL DEFAULT 'NGN',
  billing_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS enterprise_receipts_account_idx ON enterprise_receipts (account_id, billing_date DESC);

CREATE TABLE IF NOT EXISTS enterprise_plans (
  tier VARCHAR(30) PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  monthly NUMERIC(12,2) NOT NULL DEFAULT 0,
  yearly NUMERIC(12,2) NOT NULL DEFAULT 0,
  currency VARCHAR(8) NOT NULL DEFAULT 'NGN',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  recommended BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INT NOT NULL DEFAULT 0,
  limits JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
