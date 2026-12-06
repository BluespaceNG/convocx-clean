CREATE TABLE IF NOT EXISTS super_admins (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS platform_settings (
  key VARCHAR(100) PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO platform_settings (key, value) VALUES
  ('maintenance_mode', 'false'),
  ('maintenance_message', '"The platform is currently undergoing scheduled maintenance. Please check back shortly."'),
  ('feature_flags', '{"ai": true, "whatsapp_signup": false, "voice": false, "api": false}'),
  ('email_notifications', 'true'),
  ('alert_thresholds', '{"max_conversations": 5000, "max_members": 100, "disk_percent": 85}'),
  ('enforce_2fa', 'false'),
  ('session_timeout_minutes', '480'),
  ('ip_whitelist', '[]'),
  ('sla_policies', '[{"name": "Critical", "firstResponse": 5, "resolution": 60}, {"name": "High", "firstResponse": 15, "resolution": 240}, {"name": "Normal", "firstResponse": 60, "resolution": 480}]')
ON CONFLICT (key) DO NOTHING;
