-- ConvoCX schema v1 — workspaces, memberships, contacts, labels, teams,
-- channel adapters, workspace_id scoping + RLS (CON-834)
-- Contract: PRD v6.1 D3 (multi-tenant shared Postgres, workspace scoping),
-- FR-1.1/1.2/1.4 (workspace = top-level tenant; RLS-style scoping),
-- FR-2.10 (labels), FR-2.11 (teams/departments), FR-3.1 (channel adapter
-- pattern for SMS/Voice), FR-4.1/4.2 (contacts + multi-channel identity).

-- ─────────────────────────────────────────────────────────────────────
-- 0. Shared updated_at trigger
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ─────────────────────────────────────────────────────────────────────
-- 1. Workspaces — the top-level tenant (FR-1.1). Billing stays on
--    `accounts`; a workspace links to its billing account via account_id.
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS workspaces (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    slug VARCHAR(120),
    industry VARCHAR(100),
    company_size VARCHAR(50),
    residency_region VARCHAR(20) NOT NULL DEFAULT 'lagos',  -- D28 (lagos | frankfurt | us-east)
    status VARCHAR(20) NOT NULL DEFAULT 'active',           -- active | suspended | cancelled
    account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
    settings JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_workspaces_slug ON workspaces(slug) WHERE slug IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_workspaces_account_id ON workspaces(account_id);

DROP TRIGGER IF EXISTS trg_workspaces_updated_at ON workspaces;
CREATE TRIGGER trg_workspaces_updated_at
  BEFORE UPDATE ON workspaces
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ─────────────────────────────────────────────────────────────────────
-- 2. Workspace memberships (FR-1.2: a user belongs to multiple workspaces).
--    role_key references the RBAC scaffold from 012_rbac.sql.
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS workspace_members (
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_key VARCHAR(50) NOT NULL DEFAULT 'agent' REFERENCES roles(key),
    status VARCHAR(20) NOT NULL DEFAULT 'active',   -- active | invited | suspended | removed
    invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
    joined_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON workspace_members(user_id);
CREATE INDEX IF NOT EXISTS idx_workspace_members_role ON workspace_members(role_key);

DROP TRIGGER IF EXISTS trg_workspace_members_updated_at ON workspace_members;
CREATE TRIGGER trg_workspace_members_updated_at
  BEFORE UPDATE ON workspace_members
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ─────────────────────────────────────────────────────────────────────
-- 3. Contacts + contact channels (FR-4.1/4.2)
--    A contact can be reached on multiple messaging channels; each
--    (channel_type, identifier) pair is a distinct reachable identity.
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS contacts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    external_id VARCHAR(255),
    name VARCHAR(255),
    email VARCHAR(255),
    phone VARCHAR(50),
    avatar_url TEXT,
    custom_attributes JSONB NOT NULL DEFAULT '{}',
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contacts_workspace ON contacts(workspace_id);
CREATE INDEX IF NOT EXISTS idx_contacts_workspace_email ON contacts(workspace_id, email);
CREATE INDEX IF NOT EXISTS idx_contacts_workspace_phone ON contacts(workspace_id, phone);

DROP TRIGGER IF EXISTS trg_contacts_updated_at ON contacts;
CREATE TRIGGER trg_contacts_updated_at
  BEFORE UPDATE ON contacts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS contact_channels (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    channel_type VARCHAR(50) NOT NULL,   -- whatsapp | email | telegram | sms | voice | web | ...
    identifier VARCHAR(255) NOT NULL,    -- phone / email / page id / username
    metadata JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (contact_id, channel_type, identifier)
);

CREATE INDEX IF NOT EXISTS idx_contact_channels_workspace ON contact_channels(workspace_id);
CREATE INDEX IF NOT EXISTS idx_contact_channels_identifier ON contact_channels(channel_type, identifier);

-- ─────────────────────────────────────────────────────────────────────
-- 4. Labels + conversation_labels (FR-2.10)
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS labels (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    color VARCHAR(20) NOT NULL DEFAULT '#6366f1',
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (workspace_id, name)
);

CREATE INDEX IF NOT EXISTS idx_labels_workspace ON labels(workspace_id);

DROP TRIGGER IF EXISTS trg_labels_updated_at ON labels;
CREATE TRIGGER trg_labels_updated_at
  BEFORE UPDATE ON labels
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS conversation_labels (
    conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    label_id UUID NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (conversation_id, label_id)
);

CREATE INDEX IF NOT EXISTS idx_conversation_labels_label ON conversation_labels(label_id);
CREATE INDEX IF NOT EXISTS idx_conversation_labels_workspace ON conversation_labels(workspace_id);

-- ─────────────────────────────────────────────────────────────────────
-- 5. Teams & departments (FR-2.11)
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS teams (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    description TEXT,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (workspace_id, name)
);

CREATE INDEX IF NOT EXISTS idx_teams_workspace ON teams(workspace_id);

DROP TRIGGER IF EXISTS trg_teams_updated_at ON teams;
CREATE TRIGGER trg_teams_updated_at
  BEFORE UPDATE ON teams
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS team_members (
    team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (team_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_team_members_user ON team_members(user_id);
CREATE INDEX IF NOT EXISTS idx_team_members_workspace ON team_members(workspace_id);

-- ─────────────────────────────────────────────────────────────────────
-- 6. Channel adapter pattern (FR-3.1, D18/D27)
--    channel_adapter_types = catalog of supported adapter kinds
--    (SMS: Termii/Twilio/self-hosted; Voice: Twilio/FreeSWITCH/self-hosted;
--    plus messaging/email/web adapters). channel_adapters binds a concrete
--    adapter instance + provider config to a channels row.
-- ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS channel_adapter_types (
    key VARCHAR(50) PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    category VARCHAR(20) NOT NULL,   -- sms | voice | messaging | email | web | api
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS channel_adapters (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    adapter_type_key VARCHAR(50) NOT NULL REFERENCES channel_adapter_types(key),
    provider VARCHAR(100),           -- termii | twilio | freeswitch | self_hosted | ...
    config JSONB NOT NULL DEFAULT '{}',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    status VARCHAR(20) NOT NULL DEFAULT 'disconnected',
    last_connected_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (channel_id, adapter_type_key)
);

CREATE INDEX IF NOT EXISTS idx_channel_adapters_workspace ON channel_adapters(workspace_id);
CREATE INDEX IF NOT EXISTS idx_channel_adapters_type ON channel_adapters(adapter_type_key);

DROP TRIGGER IF EXISTS trg_channel_adapters_updated_at ON channel_adapters;
CREATE TRIGGER trg_channel_adapters_updated_at
  BEFORE UPDATE ON channel_adapters
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ─────────────────────────────────────────────────────────────────────
-- 7. workspace_id columns on existing tenant tables + indexes
-- ─────────────────────────────────────────────────────────────────────
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL;
ALTER TABLE channels ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES workspaces(id) ON DELETE CASCADE;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES workspaces(id) ON DELETE CASCADE;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES workspaces(id) ON DELETE CASCADE;
ALTER TABLE team_invites ADD COLUMN IF NOT EXISTS workspace_id UUID REFERENCES workspaces(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_accounts_workspace ON accounts(workspace_id);
CREATE INDEX IF NOT EXISTS idx_users_workspace ON users(workspace_id);
CREATE INDEX IF NOT EXISTS idx_channels_workspace ON channels(workspace_id);
CREATE INDEX IF NOT EXISTS idx_conversations_workspace ON conversations(workspace_id);
CREATE INDEX IF NOT EXISTS idx_messages_workspace ON messages(workspace_id);
CREATE INDEX IF NOT EXISTS idx_team_invites_workspace ON team_invites(workspace_id);

-- ─────────────────────────────────────────────────────────────────────
-- 8. Backfill — one workspace per existing account; map every account-
--    scoped row onto workspace_id. Idempotent: only touches rows that
--    do not already carry a workspace_id.
-- ─────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  a RECORD;
  ws_id UUID;
BEGIN
  FOR a IN
    SELECT id, name FROM accounts
    WHERE NOT EXISTS (SELECT 1 FROM workspaces w WHERE w.account_id = accounts.id)
  LOOP
    INSERT INTO workspaces (id, name, slug, account_id)
    VALUES (
      uuid_generate_v4(),
      a.name,
      lower(regexp_replace(a.name, '[^a-z0-9]+', '-', 'gi')) || '-' || substr(replace(a.id::text, '-', ''), 1, 8),
      a.id
    )
    RETURNING id INTO ws_id;

    UPDATE accounts      SET workspace_id = ws_id WHERE id = a.id;
    UPDATE users         SET workspace_id = ws_id WHERE account_id = a.id AND workspace_id IS NULL;
    UPDATE channels      SET workspace_id = ws_id WHERE account_id = a.id AND workspace_id IS NULL;
    UPDATE conversations SET workspace_id = ws_id WHERE account_id = a.id AND workspace_id IS NULL;
    UPDATE team_invites  SET workspace_id = ws_id WHERE account_id = a.id AND workspace_id IS NULL;

    INSERT INTO workspace_members (workspace_id, user_id, role_key, status, joined_at)
    SELECT ws_id, u.id, COALESCE(u.role, 'agent'), 'active', NOW()
    FROM users u
    WHERE u.account_id = a.id
    ON CONFLICT (workspace_id, user_id) DO NOTHING;
  END LOOP;
END $$;

-- Messages carry workspace_id denormalised from their conversation so RLS and
-- listing queries do not need a join.
UPDATE messages m
SET workspace_id = c.workspace_id
FROM conversations c
WHERE m.conversation_id = c.id
  AND m.workspace_id IS NULL
  AND c.workspace_id IS NOT NULL;

-- ─────────────────────────────────────────────────────────────────────
-- 9. RLS helpers — per-session GUCs set by the auth middleware
--    (app.workspace_id, app.user_id). SECURITY DEFINER so the checks run as
--    the table owner and do not recurse into RLS on their own tables.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION app_current_workspace_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.workspace_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app_current_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app_is_super_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (SELECT 1 FROM super_admins WHERE user_id = app_current_user_id());
$$;

-- True when the current session user is an active member of the target
-- workspace, or is a platform super admin.
CREATE OR REPLACE FUNCTION app_is_workspace_member(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT (app_is_super_admin()
          OR EXISTS (
            SELECT 1 FROM workspace_members wm
            WHERE wm.workspace_id = target
              AND wm.user_id = app_current_user_id()
              AND wm.status = 'active'
          ));
$$;

-- Convenience predicate used by tenant RLS policies: the row's workspace is
-- the session workspace AND the session user is a member (or super admin).
CREATE OR REPLACE FUNCTION app_tenant_visible(ws_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT (ws_id IS NOT NULL
          AND ws_id = app_current_workspace_id()
          AND app_is_workspace_member(ws_id));
$$;

-- ─────────────────────────────────────────────────────────────────────
-- 10. RLS policies
--     Workspaces / memberships / contacts / labels / teams / adapters are
--     fully enabled. Tenant tables that predate this migration (users,
--     channels, conversations, messages) get the same policy set but RLS is
--     left OFF so existing application flows are unaffected until the auth
--     middleware sets the session GUCs (follow-up CON-835); the policy text
--     is identical so flipping ENABLE + FORCE is the only change needed.
--     NOTE: table owners bypass RLS by default; production hardening adds
--     FORCE ROW LEVEL SECURITY once GUC wiring lands.
-- ─────────────────────────────────────────────────────────────────────

-- Workspaces
ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspaces_select ON workspaces;
CREATE POLICY workspaces_select ON workspaces FOR SELECT
  USING (app_is_workspace_member(id));
DROP POLICY IF EXISTS workspaces_insert ON workspaces;
CREATE POLICY workspaces_insert ON workspaces FOR INSERT
  WITH CHECK (true);  -- creator becomes admin; RBAC + app enforce on create
DROP POLICY IF EXISTS workspaces_update ON workspaces;
CREATE POLICY workspaces_update ON workspaces FOR UPDATE
  USING (app_is_workspace_member(id));
DROP POLICY IF EXISTS workspaces_delete ON workspaces;
CREATE POLICY workspaces_delete ON workspaces FOR DELETE
  USING (app_is_super_admin());

-- Workspace memberships (members can read memberships of their workspaces;
-- admins manage; a user always sees their own rows)
ALTER TABLE workspace_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_members_select ON workspace_members;
CREATE POLICY workspace_members_select ON workspace_members FOR SELECT
  USING (user_id = app_current_user_id() OR app_is_workspace_member(workspace_id));
DROP POLICY IF EXISTS workspace_members_insert ON workspace_members;
CREATE POLICY workspace_members_insert ON workspace_members FOR INSERT
  WITH CHECK (app_is_workspace_member(workspace_id) OR app_is_super_admin());
DROP POLICY IF EXISTS workspace_members_update ON workspace_members;
CREATE POLICY workspace_members_update ON workspace_members FOR UPDATE
  USING (app_is_workspace_member(workspace_id));
DROP POLICY IF EXISTS workspace_members_delete ON workspace_members;
CREATE POLICY workspace_members_delete ON workspace_members FOR DELETE
  USING (app_is_workspace_member(workspace_id));

-- Generic tenant policy: SELECT/INSERT/UPDATE/DELETE scoped by workspace
-- visibility helper. Applied to contacts, contact_channels, labels,
-- conversation_labels, teams, team_members, channel_adapters.
ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS contacts_select ON contacts;
CREATE POLICY contacts_select ON contacts FOR SELECT USING (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS contacts_insert ON contacts;
CREATE POLICY contacts_insert ON contacts FOR INSERT WITH CHECK (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS contacts_update ON contacts;
CREATE POLICY contacts_update ON contacts FOR UPDATE USING (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS contacts_delete ON contacts;
CREATE POLICY contacts_delete ON contacts FOR DELETE USING (app_tenant_visible(workspace_id));

ALTER TABLE contact_channels ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS contact_channels_select ON contact_channels;
CREATE POLICY contact_channels_select ON contact_channels FOR SELECT USING (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS contact_channels_insert ON contact_channels;
CREATE POLICY contact_channels_insert ON contact_channels FOR INSERT WITH CHECK (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS contact_channels_update ON contact_channels;
CREATE POLICY contact_channels_update ON contact_channels FOR UPDATE USING (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS contact_channels_delete ON contact_channels;
CREATE POLICY contact_channels_delete ON contact_channels FOR DELETE USING (app_tenant_visible(workspace_id));

ALTER TABLE labels ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS labels_select ON labels;
CREATE POLICY labels_select ON labels FOR SELECT USING (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS labels_insert ON labels;
CREATE POLICY labels_insert ON labels FOR INSERT WITH CHECK (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS labels_update ON labels;
CREATE POLICY labels_update ON labels FOR UPDATE USING (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS labels_delete ON labels;
CREATE POLICY labels_delete ON labels FOR DELETE USING (app_tenant_visible(workspace_id));

ALTER TABLE conversation_labels ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS conversation_labels_select ON conversation_labels;
CREATE POLICY conversation_labels_select ON conversation_labels FOR SELECT USING (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS conversation_labels_insert ON conversation_labels;
CREATE POLICY conversation_labels_insert ON conversation_labels FOR INSERT WITH CHECK (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS conversation_labels_delete ON conversation_labels;
CREATE POLICY conversation_labels_delete ON conversation_labels FOR DELETE USING (app_tenant_visible(workspace_id));

ALTER TABLE teams ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS teams_select ON teams;
CREATE POLICY teams_select ON teams FOR SELECT USING (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS teams_insert ON teams;
CREATE POLICY teams_insert ON teams FOR INSERT WITH CHECK (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS teams_update ON teams;
CREATE POLICY teams_update ON teams FOR UPDATE USING (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS teams_delete ON teams;
CREATE POLICY teams_delete ON teams FOR DELETE USING (app_tenant_visible(workspace_id));

ALTER TABLE team_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS team_members_select ON team_members;
CREATE POLICY team_members_select ON team_members FOR SELECT USING (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS team_members_insert ON team_members;
CREATE POLICY team_members_insert ON team_members FOR INSERT WITH CHECK (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS team_members_delete ON team_members;
CREATE POLICY team_members_delete ON team_members FOR DELETE USING (app_tenant_visible(workspace_id));

ALTER TABLE channel_adapters ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS channel_adapters_select ON channel_adapters;
CREATE POLICY channel_adapters_select ON channel_adapters FOR SELECT USING (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS channel_adapters_insert ON channel_adapters;
CREATE POLICY channel_adapters_insert ON channel_adapters FOR INSERT WITH CHECK (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS channel_adapters_update ON channel_adapters;
CREATE POLICY channel_adapters_update ON channel_adapters FOR UPDATE USING (app_tenant_visible(workspace_id));
DROP POLICY IF EXISTS channel_adapters_delete ON channel_adapters;
CREATE POLICY channel_adapters_delete ON channel_adapters FOR DELETE USING (app_tenant_visible(workspace_id));

-- Pre-existing tenant tables: policies created, RLS intentionally NOT enabled
-- yet (see header note). conversations also carries a super-admin override so
-- support tooling can operate cross-workspace once RLS is flipped on.
DROP POLICY IF EXISTS conversations_select ON conversations;
CREATE POLICY conversations_select ON conversations FOR SELECT
  USING (app_tenant_visible(workspace_id) OR app_is_super_admin());
DROP POLICY IF EXISTS conversations_insert ON conversations;
CREATE POLICY conversations_insert ON conversations FOR INSERT
  WITH CHECK (app_tenant_visible(workspace_id) OR app_is_super_admin());
DROP POLICY IF EXISTS conversations_update ON conversations;
CREATE POLICY conversations_update ON conversations FOR UPDATE
  USING (app_tenant_visible(workspace_id) OR app_is_super_admin());
DROP POLICY IF EXISTS conversations_delete ON conversations;
CREATE POLICY conversations_delete ON conversations FOR DELETE
  USING (app_tenant_visible(workspace_id) OR app_is_super_admin());

DROP POLICY IF EXISTS messages_select ON messages;
CREATE POLICY messages_select ON messages FOR SELECT
  USING (app_tenant_visible(workspace_id) OR app_is_super_admin());
DROP POLICY IF EXISTS messages_insert ON messages;
CREATE POLICY messages_insert ON messages FOR INSERT
  WITH CHECK (app_tenant_visible(workspace_id) OR app_is_super_admin());
DROP POLICY IF EXISTS messages_update ON messages;
CREATE POLICY messages_update ON messages FOR UPDATE
  USING (app_tenant_visible(workspace_id) OR app_is_super_admin());
DROP POLICY IF EXISTS messages_delete ON messages;
CREATE POLICY messages_delete ON messages FOR DELETE
  USING (app_tenant_visible(workspace_id) OR app_is_super_admin());

DROP POLICY IF EXISTS channels_select ON channels;
CREATE POLICY channels_select ON channels FOR SELECT
  USING (app_tenant_visible(workspace_id) OR app_is_super_admin());
DROP POLICY IF EXISTS channels_insert ON channels;
CREATE POLICY channels_insert ON channels FOR INSERT
  WITH CHECK (app_tenant_visible(workspace_id) OR app_is_super_admin());
DROP POLICY IF EXISTS channels_update ON channels;
CREATE POLICY channels_update ON channels FOR UPDATE
  USING (app_tenant_visible(workspace_id) OR app_is_super_admin());
DROP POLICY IF EXISTS channels_delete ON channels;
CREATE POLICY channels_delete ON channels FOR DELETE
  USING (app_tenant_visible(workspace_id) OR app_is_super_admin());

-- users: identity table; RLS intentionally left off (membership gates access).
-- (Section 10 ends)