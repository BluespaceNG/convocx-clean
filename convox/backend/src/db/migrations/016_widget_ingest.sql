-- ConvoCX CON-841 — web chat widget ingest (FR-3.2.1)
--
-- Public, unauthenticated widget messages must land in the unified inbox
-- conversation queue (conversations + messages) for the workspace that owns
-- the widget channel. Those tables sit behind RLS (CON-834/838) which requires
-- an authenticated workspace member session, so a bare INSERT from the public
-- widget route would be rejected.
--
-- This migration adds a SECURITY DEFINER function that performs the widget
-- write on the caller's behalf: it validates the channel site key, resolves the
-- owning workspace, switches the session context to that workspace's first
-- active admin member (so the tenant RLS policies pass), then upserts the
-- conversation and inserts the inbound message atomically.
--
-- Security notes:
--   * Only rows whose channel matches a live 'website' channel's widgetKey are
--     ever touched — a site key grants write access to exactly one workspace's
--     web-chat inbox, nothing else.
--   * SECURITY DEFINER runs as the table owner; combined with the resolved
--     member GUC context, the existing RLS WITH CHECK clauses are satisfied
--     rather than bypassed, keeping the tenant boundary intact.
--   * Idempotent (CREATE OR REPLACE); tracked by the migration runner.

-- ─────────────────────────────────────────────────────────────────────
-- Helper: resolve the workspace context for a widget site key.
-- Returns NULL when the site key does not match a live website channel.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION widget_resolve_channel(p_site_key TEXT)
RETURNS TABLE (channel_id UUID, workspace_id UUID, account_id UUID)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT c.id, c.workspace_id, c.account_id
  FROM channels c
  WHERE c.platform = 'website'
    AND c.is_active = true
    AND c.platform_metadata->>'widgetKey' = p_site_key
  LIMIT 1;
$$;

-- ─────────────────────────────────────────────────────────────────────
-- Resolve public branding config for a widget site key (launcher title,
-- greeting, accent colour). SECURITY DEFINER so the public config endpoint
-- works under tenant RLS (a site key proves the widget's workspace).
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION widget_get_config(p_site_key TEXT)
RETURNS TABLE (channel_id UUID, channel_name TEXT, greeting TEXT, primary_color TEXT, is_active BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT c.id, c.name, COALESCE(c.platform_metadata->>'greeting', ''),
         COALESCE(c.platform_metadata->>'primaryColor', '#7c5cfc'), c.is_active
  FROM channels c
  WHERE c.platform = 'website'
    AND c.platform_metadata->>'widgetKey' = p_site_key
  LIMIT 1;
$$;

-- ─────────────────────────────────────────────────────────────────────
-- Ingest one widget inbound message (pre-chat form or follow-up).
-- Returns the conversation + message ids, or raises when the site key is
-- invalid / the channel is not active.
-- ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION widget_ingest_message(
  p_site_key TEXT,
  p_visitor_external_id TEXT,
  p_visitor_name TEXT,
  p_visitor_email TEXT,
  p_body TEXT,
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS TABLE (conversation_id UUID, message_id UUID, workspace_id UUID, account_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_channel_id UUID;
  v_workspace_id UUID;
  v_account_id UUID;
  v_member_user_id UUID;
  v_conversation_id UUID;
  v_visitor_key TEXT;
BEGIN
  SELECT c.channel_id, c.workspace_id, c.account_id
    INTO v_channel_id, v_workspace_id, v_account_id
    FROM widget_resolve_channel(p_site_key) c;

  IF v_channel_id IS NULL OR v_workspace_id IS NULL THEN
    RAISE EXCEPTION 'invalid widget site key' USING ERRCODE = '22023';
  END IF;

  -- Use the workspace's first active admin as the RLS session identity so the
  -- tenant WITH CHECK clauses pass. This is the workspace the site key grants
  -- access to — never a different tenant.
  SELECT user_id INTO v_member_user_id
  FROM workspace_members wm
  WHERE wm.workspace_id = v_workspace_id
    AND wm.status = 'active'
    AND wm.role_key IN ('workspace_admin', 'admin', 'agent')
  ORDER BY wm.joined_at NULLS LAST, wm.created_at
  LIMIT 1;

  PERFORM set_config('app.workspace_id', v_workspace_id::text, true);
  PERFORM set_config('app.user_id', COALESCE(v_member_user_id::text, ''), true);

  -- Stable visitor key: explicit external id, else a hash of the site key +
  -- email so the same visitor reuses one conversation.
  v_visitor_key := COALESCE(NULLIF(p_visitor_external_id, ''),
                            'widget:' || encode(sha256((p_site_key || ':' || COALESCE(p_visitor_email, ''))::bytea), 'hex'));

  -- Upsert the conversation for this visitor on the widget channel.
  SELECT id INTO v_conversation_id
  FROM conversations
  WHERE channel_id = v_channel_id AND external_id = v_visitor_key
  LIMIT 1;

  IF v_conversation_id IS NULL THEN
    INSERT INTO conversations (
      channel_id, external_id, subject, status, priority,
      participant_data, last_message_at, account_id, workspace_id
    )
    VALUES (
      v_channel_id, v_visitor_key,
      COALESCE(NULLIF(p_visitor_name, ''), 'Website visitor'),
      'open', 'normal',
      jsonb_build_object(
        'name', COALESCE(p_visitor_name, ''),
        'email', COALESCE(p_visitor_email, ''),
        'source', 'widget',
        'visitor_external_id', p_visitor_external_id
      ),
      NOW(), v_account_id, v_workspace_id
    )
    RETURNING id INTO v_conversation_id;
  ELSE
    UPDATE conversations
    SET participant_data = participant_data
          || jsonb_build_object(
               'name', COALESCE(p_visitor_name, ''),
               'email', COALESCE(p_visitor_email, '')
             ),
        updated_at = NOW()
    WHERE id = v_conversation_id;
  END IF;

  INSERT INTO messages (conversation_id, direction, body, sender_data, metadata, workspace_id)
  VALUES (
    v_conversation_id, 'inbound', p_body,
    jsonb_build_object(
      'name', COALESCE(p_visitor_name, ''),
      'email', COALESCE(p_visitor_email, ''),
      'source', 'widget'
    ),
    COALESCE(p_metadata, '{}'::jsonb), v_workspace_id
  );

  UPDATE conversations
  SET last_message_at = NOW(), updated_at = NOW()
  WHERE id = v_conversation_id;

  RETURN QUERY
    SELECT v_conversation_id, (SELECT id FROM messages m WHERE m.conversation_id = v_conversation_id
                               ORDER BY m.created_at DESC LIMIT 1),
           v_workspace_id, v_account_id;
END;
$$;