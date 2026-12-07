-- 019_sso_links.sql — AllPost SSO identity links (PRD B-1.1, M2-a).
--
-- Maps an AllPost (Mixpost) user to their ConvoCX user after the OAuth
-- code flow. Email match links existing users; new users get their own
-- starter account (see linkOrCreateConvoxUser). Workspace consolidation
-- across the bundle is an M2-b follow-up, NOT silent merging — hence the
-- recorded provider_workspace_id for the future mapping pass.
CREATE TABLE IF NOT EXISTS sso_links (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  convox_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider VARCHAR(50) NOT NULL DEFAULT 'allpost',
  provider_user_id VARCHAR(255) NOT NULL,
  provider_workspace_id VARCHAR(255),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(provider, provider_user_id)
);
CREATE INDEX IF NOT EXISTS idx_sso_links_convox_user ON sso_links(convox_user_id);
