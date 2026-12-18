-- 059: Growth Phase 3B — agent meeting calendar, public booking links,
-- reminders and lead ownership/reassignment.
--
-- outreach_meetings is the human meeting layer (distinct from scheduled
-- outreach emails). Customers can self-book via an agent's booking link;
-- agents can create meetings manually. Reminders and prep live on top of the
-- existing contact/lead/conversation record. owner_id lets a manager move a
-- customer (and their meetings/conversation) to another active agent.
ALTER TABLE outreach_leads ADD COLUMN IF NOT EXISTS owner_id UUID REFERENCES users(id) ON DELETE SET NULL;
UPDATE outreach_leads SET owner_id = COALESCE(approved_by, created_by)
WHERE owner_id IS NULL AND COALESCE(approved_by, created_by) IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_outreach_leads_owner ON outreach_leads (account_id, workspace_id, owner_id);

CREATE TABLE IF NOT EXISTS outreach_booking_links (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  token VARCHAR(64) NOT NULL UNIQUE,
  timezone VARCHAR(64) NOT NULL DEFAULT 'UTC',
  avail_days INTEGER[] NOT NULL DEFAULT ARRAY[1,2,3,4,5],
  window_start VARCHAR(5) NOT NULL DEFAULT '09:00',
  window_end VARCHAR(5) NOT NULL DEFAULT '17:00',
  slot_minutes INTEGER NOT NULL DEFAULT 30,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_outreach_booking_links_scope ON outreach_booking_links (account_id, workspace_id);

CREATE TABLE IF NOT EXISTS outreach_meetings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
  lead_id UUID REFERENCES outreach_leads(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  title VARCHAR(255) NOT NULL DEFAULT 'Meeting',
  scheduled_at TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 30,
  timezone VARCHAR(64) NOT NULL DEFAULT 'UTC',
  status VARCHAR(20) NOT NULL DEFAULT 'scheduled', -- scheduled | completed | cancelled | no_show
  location VARCHAR(500),
  booked_by_name VARCHAR(255),
  booked_by_email VARCHAR(320),
  booked_by_phone VARCHAR(80),
  notes TEXT,
  source VARCHAR(30) NOT NULL DEFAULT 'manual', -- manual | booking_link | growth
  reminder_sent_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_outreach_meetings_scope ON outreach_meetings (account_id, workspace_id, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_outreach_meetings_assignee ON outreach_meetings (assigned_to, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_outreach_meetings_lead ON outreach_meetings (lead_id);
CREATE INDEX IF NOT EXISTS idx_outreach_meetings_contact ON outreach_meetings (contact_id);
CREATE INDEX IF NOT EXISTS idx_outreach_meetings_reminder ON outreach_meetings (scheduled_at)
  WHERE status = 'scheduled' AND reminder_sent_at IS NULL;
