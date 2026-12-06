-- Full-text search on conversations using PostgreSQL tsvector
-- Indexes subject (weight A) and participant name (weight B)

ALTER TABLE conversations ADD COLUMN IF NOT EXISTS search_vector tsvector;

CREATE INDEX IF NOT EXISTS idx_conversations_search_vector ON conversations USING GIN (search_vector);

CREATE OR REPLACE FUNCTION update_conversation_search_vector()
RETURNS trigger AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', COALESCE(NEW.subject, '')), 'A') ||
    setweight(to_tsvector('english', COALESCE(NEW.participant_data->>'name', '')), 'B');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_conversations_search_vector ON conversations;
CREATE TRIGGER trg_conversations_search_vector
  BEFORE INSERT OR UPDATE OF subject, participant_data
  ON conversations
  FOR EACH ROW
  EXECUTE FUNCTION update_conversation_search_vector();

-- Backfill existing rows
UPDATE conversations SET search_vector =
  setweight(to_tsvector('english', COALESCE(subject, '')), 'A') ||
  setweight(to_tsvector('english', COALESCE(participant_data->>'name', '')), 'B');
