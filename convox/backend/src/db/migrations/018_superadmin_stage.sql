-- 018_superadmin_stage.sql — backfill for 012_rbac.sql drift.
--
-- The stage column + check were appended to 012_rbac.sql AFTER databases had
-- already recorded 012 as applied, so the migrate runner (which skips applied
-- files) never executed them. Symptoms: new backend login 500s with
-- `column "stage" does not exist` on any DB restored from a pre-fix backup
-- (found on staging 2026-12-07 during the prod-backup restore drill).
-- Fully idempotent: safe to run on fresh and existing databases.

ALTER TABLE super_admins ADD COLUMN IF NOT EXISTS stage INTEGER NOT NULL DEFAULT 1;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'super_admins_stage_check' AND conrelid = 'super_admins'::regclass
  ) THEN
    ALTER TABLE super_admins ADD CONSTRAINT super_admins_stage_check CHECK (stage IN (1, 2));
  END IF;
END $$;
