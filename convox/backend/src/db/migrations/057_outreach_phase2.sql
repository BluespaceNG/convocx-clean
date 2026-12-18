-- 057: Growth Agent Phase 2 — playbook, learning and trust controls.
-- 1. Draft provenance: preserve the original agent draft when a human edits it
--    so the learning insights can measure human input without extra tables.
-- 2. Workspace suppression / do-not-contact list (checked on import + send,
--    populated on reply opt-out or manual unsubscribe).
-- 3. New `growth.manage` permission for approve/send/configuration actions.
--    Workspace admins + super admins get it by default; agents stay read-only
--    unless an admin grants it in the RBAC matrix.

ALTER TABLE outreach_drafts
  ADD COLUMN IF NOT EXISTS original_subject VARCHAR(250),
  ADD COLUMN IF NOT EXISTS original_body TEXT,
  ADD COLUMN IF NOT EXISTS edit_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS outreach_suppressions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  email VARCHAR(320),
  domain VARCHAR(255),
  reason VARCHAR(80) NOT NULL DEFAULT 'manual',
  note VARCHAR(500),
  source VARCHAR(80) NOT NULL DEFAULT 'manual',
  lead_id UUID REFERENCES outreach_leads(id) ON DELETE SET NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (email IS NOT NULL OR domain IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_outreach_suppressions_scope ON outreach_suppressions(account_id, workspace_id, created_at DESC);
-- Expression unique indexes (workspace may be NULL on legacy accounts).
CREATE UNIQUE INDEX IF NOT EXISTS idx_outreach_suppressions_email_uniq
  ON outreach_suppressions (account_id, COALESCE(workspace_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(email))
  WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_outreach_suppressions_domain_uniq
  ON outreach_suppressions (account_id, COALESCE(workspace_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(domain))
  WHERE domain IS NOT NULL;

-- Tenant defence-in-depth for the new table (application queries already
-- scope by account_id + workspace_id).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'app_tenant_visible') THEN
    EXECUTE 'ALTER TABLE outreach_suppressions ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS outreach_suppressions_tenant_select ON outreach_suppressions';
    EXECUTE 'CREATE POLICY outreach_suppressions_tenant_select ON outreach_suppressions FOR SELECT USING (app_tenant_visible(workspace_id) OR app_is_super_admin())';
    EXECUTE 'DROP POLICY IF EXISTS outreach_suppressions_tenant_insert ON outreach_suppressions';
    EXECUTE 'CREATE POLICY outreach_suppressions_tenant_insert ON outreach_suppressions FOR INSERT WITH CHECK (app_tenant_visible(workspace_id) OR app_is_super_admin())';
    EXECUTE 'DROP POLICY IF EXISTS outreach_suppressions_tenant_update ON outreach_suppressions';
    EXECUTE 'CREATE POLICY outreach_suppressions_tenant_update ON outreach_suppressions FOR UPDATE USING (app_tenant_visible(workspace_id) OR app_is_super_admin())';
    EXECUTE 'DROP POLICY IF EXISTS outreach_suppressions_tenant_delete ON outreach_suppressions';
    EXECUTE 'CREATE POLICY outreach_suppressions_tenant_delete ON outreach_suppressions FOR DELETE USING (app_tenant_visible(workspace_id) OR app_is_super_admin())';
  END IF;
END $$;

INSERT INTO permissions (key, name, description, category) VALUES
  ('growth.manage', 'Manage Growth Agent', 'Configure playbook and suppression list, approve leads and send outreach emails', 'growth')
ON CONFLICT (key) DO NOTHING;

-- Seed every existing role (including custom roles) with a default; admins get
-- management access, everyone else stays read-only unless changed in RBAC.
INSERT INTO role_permissions (role_key, permission_key, enabled)
SELECT r.key, 'growth.manage',
       CASE WHEN r.key IN ('workspace_admin', 'super_admin_s1', 'super_admin_s2') THEN TRUE ELSE FALSE END
FROM roles r
ON CONFLICT (role_key, permission_key) DO NOTHING;
