-- 042: member suspension + widget config exposure.
-- users.status: active | suspended (suspended users cannot sign in or use
-- the API; super admins suspend/reactivate from Teams / Workspace Settings).
ALTER TABLE users ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active';

-- (DROP first: CREATE OR REPLACE cannot change the return type.)
DROP FUNCTION IF EXISTS widget_get_config(text);

-- widget_get_config also returns platform_metadata so the public config
-- endpoint can expose greeting/title/pre-chat settings in one round trip.
CREATE OR REPLACE FUNCTION widget_get_config(p_site_key TEXT)
RETURNS TABLE (channel_id UUID, channel_name TEXT, greeting TEXT, primary_color TEXT, is_active BOOLEAN, platform_metadata JSONB)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT c.id, c.name, COALESCE(c.platform_metadata->>'greeting', ''),
         COALESCE(c.platform_metadata->>'primaryColor', '#7c5cfc'), c.is_active,
         COALESCE(c.platform_metadata, '{}'::jsonb)
  FROM channels c
  WHERE c.platform = 'website'
    AND c.platform_metadata->>'widgetKey' = p_site_key
  LIMIT 1;
$$;
