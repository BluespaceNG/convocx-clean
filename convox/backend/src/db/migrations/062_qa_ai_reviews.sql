-- 062: AI call QA reviews. Reviews can be scored by a human or suggested by
-- the AI QA reviewer; low-confidence or sensitive calls are flagged for a
-- human re-review while routine calls are scored automatically.

ALTER TABLE qa_reviews
  ADD COLUMN IF NOT EXISTS review_source VARCHAR(20) NOT NULL DEFAULT 'human',
  ADD COLUMN IF NOT EXISTS ai_confidence NUMERIC(4,3),
  ADD COLUMN IF NOT EXISTS requires_human_review BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS review_reason TEXT,
  ADD COLUMN IF NOT EXISTS criteria_reasons JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_qa_reviews_ai_review
  ON qa_reviews (account_id, workspace_id, review_source, requires_human_review, created_at DESC);
