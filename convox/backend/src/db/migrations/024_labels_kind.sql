-- 024_labels_kind.sql — separate Tags (plain keyword chips, neutral colour)
-- from Labels (coloured conversation groups). Existing rows stay labels.

ALTER TABLE labels ADD COLUMN IF NOT EXISTS kind VARCHAR(20) NOT NULL DEFAULT 'label';
