-- Paystack billing: accounts and subscriptions
-- Run: psql -U convox -d convox -f 002_stripe_billing.sql

-- Accounts (billing entity, one per customer organization)
CREATE TABLE IF NOT EXISTS accounts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    paystack_customer_code VARCHAR(255) UNIQUE,
    plan VARCHAR(50) NOT NULL DEFAULT 'starter',
    plan_status VARCHAR(50) NOT NULL DEFAULT 'active',
    subscription_code VARCHAR(255),
    email_token VARCHAR(255),
    next_payment_date TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Link users to accounts (many users per account)
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_accounts_paystack_customer_code ON accounts(paystack_customer_code);
CREATE INDEX IF NOT EXISTS idx_accounts_plan ON accounts(plan);
CREATE INDEX IF NOT EXISTS idx_users_account_id ON users(account_id);
