-- 053: CRM lifecycle/ownership + tasks & follow-ups.
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS lifecycle_stage VARCHAR(30) NOT NULL DEFAULT 'lead';
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS owner_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS lead_source VARCHAR(120);

-- Existing contacts who already have conversations are customers; the rest
-- start as leads. New manual/imported contacts default to lead.
UPDATE contacts ct
SET lifecycle_stage = 'customer'
WHERE lifecycle_stage = 'lead'
  AND EXISTS (
    SELECT 1 FROM contact_identities ci
    JOIN conversations c ON c.channel_id = ci.channel_id
    WHERE ci.contact_id = ct.id
  );

CREATE INDEX IF NOT EXISTS idx_contacts_lifecycle ON contacts(account_id, workspace_id, lifecycle_stage);
CREATE INDEX IF NOT EXISTS idx_contacts_owner ON contacts(account_id, workspace_id, owner_id);

CREATE TABLE IF NOT EXISTS crm_tasks (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES contacts(id) ON DELETE CASCADE,
  company_id UUID REFERENCES companies(id) ON DELETE SET NULL,
  title VARCHAR(255) NOT NULL,
  notes TEXT,
  due_at TIMESTAMPTZ,
  status VARCHAR(20) NOT NULL DEFAULT 'open',
  priority VARCHAR(20) NOT NULL DEFAULT 'normal',
  assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_crm_tasks_scope ON crm_tasks(account_id, workspace_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_crm_tasks_contact ON crm_tasks(contact_id);
CREATE INDEX IF NOT EXISTS idx_crm_tasks_company ON crm_tasks(company_id);
CREATE INDEX IF NOT EXISTS idx_crm_tasks_assigned ON crm_tasks(assigned_to);
