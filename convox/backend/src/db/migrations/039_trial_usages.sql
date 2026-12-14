-- 039: one free trial per owner, forever (Mixpost TrialUsage parity).
-- Recorded when a trial starts for an account owner (registration and
-- enterprise-created workspaces with an owner); repeat workspaces for the
-- same owner get no trial (trial_ends_at stamped in the past).
CREATE TABLE IF NOT EXISTS trial_usages (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
