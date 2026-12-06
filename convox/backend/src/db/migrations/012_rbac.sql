-- RBAC scaffold (CON-833): roles, permissions, configurable role permissions
-- Contract: PRD v6.1 D13 — Agent, Workspace Admin, Super Admin Stage 1 (impersonation),
-- Stage 2 (no impersonation); configurable role permissions. FR-1.1–1.5.

-- System roles (role keys align with users.role for workspace roles, and with
-- super_admins membership for platform roles).
CREATE TABLE IF NOT EXISTS roles (
    key VARCHAR(50) PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    description TEXT,
    scope VARCHAR(20) NOT NULL DEFAULT 'workspace', -- 'workspace' | 'platform'
    is_system BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Permission catalog. Keys are stable identifiers used by role_permissions.
CREATE TABLE IF NOT EXISTS permissions (
    key VARCHAR(100) PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    description TEXT,
    category VARCHAR(50) NOT NULL DEFAULT 'general',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Configurable role→permission toggles (FR-1.4). enabled controls whether the
-- role grants the permission; workspace/super admins can flip these per role.
CREATE TABLE IF NOT EXISTS role_permissions (
    role_key VARCHAR(50) NOT NULL REFERENCES roles(key) ON DELETE CASCADE,
    permission_key VARCHAR(100) NOT NULL REFERENCES permissions(key) ON DELETE CASCADE,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (role_key, permission_key)
);

-- Platform super admins now carry a stage:
--   stage 1 — full platform control, MAY impersonate users
--   stage 2 — full platform control, MAY NOT impersonate users
ALTER TABLE super_admins ADD COLUMN IF NOT EXISTS stage INTEGER NOT NULL DEFAULT 1;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'super_admins_stage_check' AND conrelid = 'super_admins'::regclass
  ) THEN
    ALTER TABLE super_admins ADD CONSTRAINT super_admins_stage_check CHECK (stage IN (1, 2));
  END IF;
END $$;

-- Existing users.role values ('admin'/'agent') map onto the new role keys.
UPDATE users SET role = 'workspace_admin' WHERE role = 'admin';

-- ── Seed system roles ────────────────────────────────────────────
INSERT INTO roles (key, name, description, scope) VALUES
  ('agent', 'Agent', 'Responds to conversations in the unified inbox', 'workspace'),
  ('workspace_admin', 'Workspace Admin', 'Manages workspace: team, channels, settings, billing', 'workspace'),
  ('super_admin_s1', 'Super Admin Stage 1', 'Platform operator with impersonation access', 'platform'),
  ('super_admin_s2', 'Super Admin Stage 2', 'Platform operator without impersonation access', 'platform')
ON CONFLICT (key) DO NOTHING;

-- ── Seed permission catalog ──────────────────────────────────────
INSERT INTO permissions (key, name, description, category) VALUES
  ('inbox.view', 'View inbox', 'View conversations and messages', 'inbox'),
  ('inbox.respond', 'Respond to conversations', 'Send replies and update conversation state', 'inbox'),
  ('inbox.assign', 'Assign conversations', 'Assign and re-assign conversations to team members', 'inbox'),
  ('channels.manage', 'Manage channels', 'Connect, configure and disable messaging channels', 'channels'),
  ('team.manage', 'Manage team', 'Invite members, manage roles and remove users', 'team'),
  ('settings.manage', 'Manage settings', 'Edit workspace settings and preferences', 'settings'),
  ('billing.view', 'View billing', 'View plan and billing details', 'billing'),
  ('billing.manage', 'Manage billing', 'Change plans, manage payment methods and invoices', 'billing'),
  ('analytics.view', 'View analytics', 'View analytics and reports', 'analytics'),
  ('api.manage', 'Manage API access', 'Create and revoke API keys and webhooks', 'api'),
  ('platform.manage', 'Manage platform', 'Platform-wide settings, accounts and monitoring', 'platform'),
  ('impersonate', 'Impersonate users', 'Sign in as another user for support (super admin stage 1 only)', 'platform')
ON CONFLICT (key) DO NOTHING;

-- ── Seed default role permissions (configurable) ─────────────────
INSERT INTO role_permissions (role_key, permission_key, enabled) VALUES
  -- Agent
  ('agent', 'inbox.view', TRUE),
  ('agent', 'inbox.respond', TRUE),
  ('agent', 'inbox.assign', TRUE),
  ('agent', 'analytics.view', TRUE),
  ('agent', 'channels.manage', FALSE),
  ('agent', 'team.manage', FALSE),
  ('agent', 'settings.manage', FALSE),
  ('agent', 'billing.view', FALSE),
  ('agent', 'billing.manage', FALSE),
  ('agent', 'api.manage', FALSE),
  ('agent', 'platform.manage', FALSE),
  ('agent', 'impersonate', FALSE),
  -- Workspace Admin
  ('workspace_admin', 'inbox.view', TRUE),
  ('workspace_admin', 'inbox.respond', TRUE),
  ('workspace_admin', 'inbox.assign', TRUE),
  ('workspace_admin', 'channels.manage', TRUE),
  ('workspace_admin', 'team.manage', TRUE),
  ('workspace_admin', 'settings.manage', TRUE),
  ('workspace_admin', 'billing.view', TRUE),
  ('workspace_admin', 'billing.manage', TRUE),
  ('workspace_admin', 'analytics.view', TRUE),
  ('workspace_admin', 'api.manage', TRUE),
  ('workspace_admin', 'platform.manage', FALSE),
  ('workspace_admin', 'impersonate', FALSE),
  -- Super Admin Stage 1 (with impersonation)
  ('super_admin_s1', 'inbox.view', TRUE),
  ('super_admin_s1', 'inbox.respond', TRUE),
  ('super_admin_s1', 'inbox.assign', TRUE),
  ('super_admin_s1', 'channels.manage', TRUE),
  ('super_admin_s1', 'team.manage', TRUE),
  ('super_admin_s1', 'settings.manage', TRUE),
  ('super_admin_s1', 'billing.view', TRUE),
  ('super_admin_s1', 'billing.manage', TRUE),
  ('super_admin_s1', 'analytics.view', TRUE),
  ('super_admin_s1', 'api.manage', TRUE),
  ('super_admin_s1', 'platform.manage', TRUE),
  ('super_admin_s1', 'impersonate', TRUE),
  -- Super Admin Stage 2 (no impersonation)
  ('super_admin_s2', 'inbox.view', TRUE),
  ('super_admin_s2', 'inbox.respond', TRUE),
  ('super_admin_s2', 'inbox.assign', TRUE),
  ('super_admin_s2', 'channels.manage', TRUE),
  ('super_admin_s2', 'team.manage', TRUE),
  ('super_admin_s2', 'settings.manage', TRUE),
  ('super_admin_s2', 'billing.view', TRUE),
  ('super_admin_s2', 'billing.manage', TRUE),
  ('super_admin_s2', 'analytics.view', TRUE),
  ('super_admin_s2', 'api.manage', TRUE),
  ('super_admin_s2', 'platform.manage', TRUE),
  ('super_admin_s2', 'impersonate', FALSE)
ON CONFLICT (role_key, permission_key) DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_role_permissions_role ON role_permissions(role_key);
CREATE INDEX IF NOT EXISTS idx_role_permissions_permission ON role_permissions(permission_key);