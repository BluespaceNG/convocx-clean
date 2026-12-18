-- 061: Growth Phase 3D — booking reschedule tokens, .ics invite sequence,
-- and confirmation tracking on meetings. The manage token lets a customer
-- edit the existing booking from their confirmation email instead of making
-- a second booking; ics_sequence increments on every reschedule so calendar
-- clients replace the old event.

ALTER TABLE outreach_meetings
  ADD COLUMN IF NOT EXISTS manage_token UUID NOT NULL DEFAULT uuid_generate_v4(),
  ADD COLUMN IF NOT EXISTS ics_sequence INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS confirmation_sent_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_outreach_meetings_manage_token
  ON outreach_meetings (manage_token);
