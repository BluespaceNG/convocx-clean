-- ConvoCX schema v1 seed (CON-834)
-- Seeds: channel adapter catalog (FR-3.1/D18/D27), a demo workspace with an
-- admin membership (linked to the first account), demo labels/teams/contacts,
-- and an SMS adapter bound to the first active channel.
-- All inserts are idempotent (guarded by existence checks).

-- ─────────────────────────────────────────────────────────────────────
-- 1. Channel adapter catalog (D18/D27: Africa / Global / self-hosted)
-- ─────────────────────────────────────────────────────────────────────
INSERT INTO channel_adapter_types (key, name, category) VALUES
  ('sms_termii',     'SMS — Termii (Africa)',       'sms'),
  ('sms_twilio',     'SMS — Twilio (Global)',       'sms'),
  ('sms_self_hosted','SMS — Self-hosted gateway',   'sms'),
  ('voice_twilio',   'Voice — Twilio (Global)',     'voice'),
  ('voice_freeswitch','Voice — FreeSWITCH/Asterisk','voice'),
  ('voice_self_hosted','Voice — Self-hosted PBX',   'voice'),
  ('whatsapp_meta',  'WhatsApp — Meta Cloud API',   'messaging'),
  ('facebook_meta',  'Facebook Messenger — Meta',   'messaging'),
  ('instagram_meta', 'Instagram DM — Meta',         'messaging'),
  ('telegram_bot',   'Telegram — Bot API',          'messaging'),
  ('line_messaging', 'Line — Messaging API',        'messaging'),
  ('tiktok_business','TikTok — Business API',       'messaging'),
  ('x_dm',           'X (Twitter) — DMs',           'messaging'),
  ('email_imap_smtp','Email — IMAP/SMTP',           'email'),
  ('web_chat',       'Web chat widget',             'web'),
  ('api_ingest',     'API — bring your own',        'api')
ON CONFLICT (key) DO NOTHING;

-- ─────────────────────────────────────────────────────────────────────
-- 2. Demo workspace (linked to the first account, if any)
-- ─────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_account_id UUID;
  v_workspace_id UUID;
  v_admin_user_id UUID;
  v_support_team_id UUID;
  v_contact_id UUID;
  v_channel_id UUID;
BEGIN
  -- Bootstrap a demo tenant on a fresh database (no accounts yet) so a new
  -- environment has a working workspace + admin to sign in with. When accounts
  -- already exist, the first account becomes the demo workspace owner instead.
  SELECT id INTO v_account_id FROM accounts ORDER BY created_at LIMIT 1;

  IF v_account_id IS NULL THEN
    INSERT INTO accounts (name, plan, plan_status)
    VALUES ('Demo Workspace', 'growth', 'active')
    RETURNING id INTO v_account_id;

    INSERT INTO users (email, password_hash, display_name, role, account_id, verified)
    VALUES (
      'admin@convocx.demo',
      '$2a$12$gEr5.yuc7/zrnAncs.2WiePRPK9M8EO2YRwH4UTpILuYR2h.8/Z6O',  -- DemoPass!2026
      'Demo Admin',
      'workspace_admin',
      v_account_id,
      TRUE
    )
    RETURNING id INTO v_admin_user_id;
  ELSE
    SELECT id INTO v_admin_user_id
    FROM users WHERE account_id = v_account_id ORDER BY created_at LIMIT 1;
  END IF;

  -- Workspace for the account
  SELECT id INTO v_workspace_id FROM workspaces WHERE account_id = v_account_id;
  IF v_workspace_id IS NULL THEN
    INSERT INTO workspaces (name, slug, industry, company_size, account_id)
    VALUES (
      (SELECT name FROM accounts WHERE id = v_account_id),
      'demo-workspace',
      'Technology',
      '1-10',
      v_account_id
    )
    RETURNING id INTO v_workspace_id;

    UPDATE accounts       SET workspace_id = v_workspace_id WHERE id = v_account_id;
    UPDATE users          SET workspace_id = v_workspace_id WHERE account_id = v_account_id;
    UPDATE channels       SET workspace_id = v_workspace_id WHERE account_id = v_account_id;
    UPDATE conversations  SET workspace_id = v_workspace_id WHERE account_id = v_account_id;
    UPDATE team_invites   SET workspace_id = v_workspace_id WHERE account_id = v_account_id;
  END IF;

  -- Admin membership for the account owner
  IF v_admin_user_id IS NOT NULL THEN
    INSERT INTO workspace_members (workspace_id, user_id, role_key, status, joined_at)
    VALUES (v_workspace_id, v_admin_user_id, 'workspace_admin', 'active', NOW())
    ON CONFLICT (workspace_id, user_id) DO NOTHING;
  END IF;

  -- Demo teams
  INSERT INTO teams (workspace_id, name, description, created_by)
  VALUES
    (v_workspace_id, 'Support', 'Front-line customer support', v_admin_user_id),
    (v_workspace_id, 'Sales',   'Inbound sales & qualification', v_admin_user_id)
  ON CONFLICT (workspace_id, name) DO NOTHING;

  SELECT id INTO v_support_team_id FROM teams
  WHERE workspace_id = v_workspace_id AND name = 'Support';

  IF v_admin_user_id IS NOT NULL AND v_support_team_id IS NOT NULL THEN
    INSERT INTO team_members (team_id, user_id, workspace_id)
    VALUES (v_support_team_id, v_admin_user_id, v_workspace_id)
    ON CONFLICT (team_id, user_id) DO NOTHING;
  END IF;

  -- Demo labels
  INSERT INTO labels (workspace_id, name, color, created_by) VALUES
    (v_workspace_id, 'VIP',    '#f59e0b', v_admin_user_id),
    (v_workspace_id, 'Bug',    '#ef4444', v_admin_user_id),
    (v_workspace_id, 'Question','#3b82f6', v_admin_user_id)
  ON CONFLICT (workspace_id, name) DO NOTHING;

  -- Demo contact + reachable channels
  INSERT INTO contacts (workspace_id, name, email, phone, created_by)
  VALUES (v_workspace_id, 'Demo Customer', 'customer@example.com', '+2348000000000', v_admin_user_id)
  ON CONFLICT DO NOTHING;

  SELECT id INTO v_contact_id FROM contacts
  WHERE workspace_id = v_workspace_id AND email = 'customer@example.com';

  IF v_contact_id IS NOT NULL THEN
    INSERT INTO contact_channels (workspace_id, contact_id, channel_type, identifier, metadata)
    VALUES
      (v_workspace_id, v_contact_id, 'email', 'customer@example.com', '{"preferred": true}'),
      (v_workspace_id, v_contact_id, 'sms',   '+2348000000000', '{}')
    ON CONFLICT (contact_id, channel_type, identifier) DO NOTHING;
  END IF;

  -- Bind an SMS adapter to the first active channel of the workspace
  SELECT id INTO v_channel_id
  FROM channels
  WHERE workspace_id = v_workspace_id AND is_active = true
  ORDER BY created_at LIMIT 1;

  IF v_channel_id IS NOT NULL THEN
    INSERT INTO channel_adapters (workspace_id, channel_id, adapter_type_key, provider, config, is_active, status)
    VALUES (v_workspace_id, v_channel_id, 'sms_twilio', 'twilio',
            '{"account_sid": "", "from_phone": ""}', true, 'disconnected')
    ON CONFLICT (channel_id, adapter_type_key) DO NOTHING;
  END IF;

  RAISE NOTICE 'Demo workspace seeded: %', v_workspace_id;
END $$;