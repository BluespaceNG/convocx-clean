-- 055: QA Reviewer workspace role + phone/QA permissions, defence-in-depth
-- RLS policies for the 054 phone/QA/AI tables, and privacy hardening hooks.

-- ── QA Reviewer role ────────────────────────────────────────────────────
INSERT INTO roles (key, name, description, scope, is_system) VALUES
  ('qa_reviewer', 'QA Reviewer', 'Reviews call recordings and scores agents against QA scorecards; no inbox or billing access', 'workspace', TRUE)
ON CONFLICT (key) DO UPDATE
  SET name = EXCLUDED.name,
      description = EXCLUDED.description,
      scope = EXCLUDED.scope,
      is_system = TRUE;

-- ── Phone / QA permission catalog ───────────────────────────────────────
INSERT INTO permissions (key, name, description, category) VALUES
  ('phone.view', 'View phone & calls', 'View call logs, recordings and transcripts allowed by role scope', 'phone'),
  ('phone.manage', 'Manage phone', 'Add business numbers, start outbound calls and transfer live calls', 'phone'),
  ('qa.review', 'Review call quality', 'Access the QA queue and scorecards, submit QA reviews and view team QA scores', 'qa')
ON CONFLICT (key) DO NOTHING;

-- Default role permissions. ON CONFLICT DO NOTHING keeps any per-role
-- toggles an admin has already customised in the RBAC matrix.
INSERT INTO role_permissions (role_key, permission_key, enabled) VALUES
  -- Agent: sees own calls only, never the QA queue/scorecards.
  ('agent', 'phone.view', TRUE),
  ('agent', 'phone.manage', FALSE),
  ('agent', 'qa.review', FALSE),
  -- QA Reviewer: QA workspace only.
  ('qa_reviewer', 'phone.view', TRUE),
  ('qa_reviewer', 'phone.manage', FALSE),
  ('qa_reviewer', 'qa.review', TRUE),
  ('qa_reviewer', 'analytics.view', TRUE),
  -- Workspace Admin + super admins: full phone/QA management.
  ('workspace_admin', 'phone.view', TRUE),
  ('workspace_admin', 'phone.manage', TRUE),
  ('workspace_admin', 'qa.review', TRUE),
  ('super_admin_s1', 'phone.view', TRUE),
  ('super_admin_s1', 'phone.manage', TRUE),
  ('super_admin_s1', 'qa.review', TRUE),
  ('super_admin_s2', 'phone.view', TRUE),
  ('super_admin_s2', 'phone.manage', TRUE),
  ('super_admin_s2', 'qa.review', TRUE)
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- ── Defence-in-depth RLS for phone / QA / AI tables ─────────────────────
-- Application queries already scope by account_id + workspace_id. These
-- policies add the same tenant boundary at the database layer for every
-- non-owner role (table owners keep bypassing RLS, matching the existing
-- 013 workspace tables which are ENABLE without FORCE). Super admins keep
-- cross-workspace support access.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'phone_numbers', 'calls', 'call_recordings', 'call_transcripts',
    'call_summaries', 'qa_scorecards', 'qa_reviews', 'ai_memories'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_select', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR SELECT USING (app_tenant_visible(workspace_id) OR app_is_super_admin())',
      t || '_tenant_select', t
    );
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_insert', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR INSERT WITH CHECK (app_tenant_visible(workspace_id) OR app_is_super_admin())',
      t || '_tenant_insert', t
    );
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_update', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR UPDATE USING (app_tenant_visible(workspace_id) OR app_is_super_admin())',
      t || '_tenant_update', t
    );
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_delete', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR DELETE USING (app_tenant_visible(workspace_id) OR app_is_super_admin())',
      t || '_tenant_delete', t
    );
  END LOOP;
END $$;
