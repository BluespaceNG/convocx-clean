-- 050: CRM companies with linked staff/customer contact records.
CREATE TABLE IF NOT EXISTS companies (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  domain VARCHAR(255),
  website VARCHAR(500),
  email VARCHAR(320),
  phone VARCHAR(60),
  industry VARCHAR(120),
  address VARCHAR(500),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_companies_account ON companies(account_id);
CREATE INDEX IF NOT EXISTS idx_companies_workspace ON companies(workspace_id);
CREATE INDEX IF NOT EXISTS idx_companies_name ON companies(account_id, lower(name));

ALTER TABLE contacts ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS company_role VARCHAR(20) NOT NULL DEFAULT 'customer';
CREATE INDEX IF NOT EXISTS idx_contacts_company ON contacts(company_id);

-- Backfill companies from existing free-text contact company values so the CRM
-- starts with linked records instead of leaving them only in attributes.
INSERT INTO companies (account_id, workspace_id, name)
SELECT c.account_id, c.workspace_id, MIN(btrim(c.additional_attributes->>'company')) AS name
FROM contacts c
WHERE c.account_id IS NOT NULL
  AND COALESCE(btrim(c.additional_attributes->>'company'), '') <> ''
GROUP BY c.account_id, c.workspace_id, lower(btrim(c.additional_attributes->>'company'));

UPDATE contacts c
SET company_id = co.id
FROM companies co
WHERE c.company_id IS NULL
  AND c.account_id = co.account_id
  AND c.workspace_id IS NOT DISTINCT FROM co.workspace_id
  AND lower(co.name) = lower(btrim(c.additional_attributes->>'company'));
