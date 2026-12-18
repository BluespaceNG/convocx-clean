-- 060: Growth Phase 3C — calendar blocks / agent leave / OOO auto-replies
-- and supervisor-only customer reassignment.
--
-- A block with user_id NULL is workspace-wide (e.g. public holiday / company
-- offsite); a block with user_id set applies to that agent (leave, training,
-- busy). Blocks remove matching booking slots and can trigger an out-of-office
-- auto-reply on inbound email while active. Reassignment gets its own
-- `growth.reassign` permission so a manager with growth.manage cannot move a
-- customer unless a supervisor grants it.
CREATE TABLE IF NOT EXISTS outreach_calendar_blocks (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE, -- NULL = global / everyone
  title VARCHAR(255) NOT NULL,
  kind VARCHAR(30) NOT NULL DEFAULT 'blocked', -- leave | holiday | blocked | training
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  timezone VARCHAR(64) NOT NULL DEFAULT 'UTC',
  notes TEXT,
  auto_reply_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  auto_reply_message TEXT,
  backup_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_at > start_at)
);
CREATE INDEX IF NOT EXISTS idx_outreach_calendar_blocks_scope
  ON outreach_calendar_blocks (account_id, workspace_id, start_at, end_at);
CREATE INDEX IF NOT EXISTS idx_outreach_calendar_blocks_user
  ON outreach_calendar_blocks (user_id, start_at, end_at);
CREATE INDEX IF NOT EXISTS idx_outreach_calendar_blocks_active
  ON outreach_calendar_blocks (account_id, workspace_id, end_at)
  WHERE auto_reply_enabled = TRUE;

INSERT INTO permissions (key, name, description, category) VALUES
  ('growth.reassign', 'Reassign Growth customers', 'Move customers, meetings, CRM owners and conversations to another agent (supervisors/admins only)', 'growth')
ON CONFLICT (key) DO NOTHING;

-- Admins/super admins get reassignment by default; agents and custom roles
-- start without it and must be explicitly granted in the RBAC matrix.
INSERT INTO role_permissions (role_key, permission_key, enabled)
SELECT r.key, 'growth.reassign',
       CASE WHEN r.key IN ('workspace_admin', 'super_admin_s1', 'super_admin_s2') THEN TRUE ELSE FALSE END
FROM roles r
ON CONFLICT (role_key, permission_key) DO NOTHING;
