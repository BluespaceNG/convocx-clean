-- 041: server-persisted per-user notification preferences (replaces the
-- browser-localStorage-only prefs on the Notifications page).
CREATE TABLE IF NOT EXISTS user_prefs (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    prefs JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
