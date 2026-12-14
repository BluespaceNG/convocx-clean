-- 034: invite → department (team) link. An admin inviting an agent into a
-- department records it here; when the invitee accepts (POST /api/teams/join)
-- they are added to that department's team_members automatically.
ALTER TABLE team_invites ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES teams(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_team_invites_department ON team_invites(department_id);
