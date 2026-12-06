import { Pool } from 'pg';
import { config } from '../../config';

// ConvoCX CON-838 — flip RLS on the pre-existing hot tables.
// Migration 013 defined identical policies on channels/conversations/messages
// but deliberately left RLS OFF so current app flows (which predate the session
// GUC wiring) were not affected. Now that authMiddleware sets app.workspace_id
// + app.user_id on a dedicated per-request client, RLS is actually enforced.
//
// In production we also apply FORCE ROW LEVEL SECURITY: the application role
// owns these tables and would otherwise bypass RLS by default (table owners are
// exempt unless FORCE is set). This is the real tenant boundary per PRD
// FR-1.4 / D3.
//
// Idempotent: ENABLE/FORCE ROW LEVEL SECURITY are no-ops when already set, and
// the migration runner tracks applied migrations by name.
export async function up(pool: Pool): Promise<void> {
  await pool.query(`
    ALTER TABLE channels ENABLE ROW LEVEL SECURITY;
    ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
  `);

  if (config.isProduction) {
    await pool.query(`
      ALTER TABLE channels FORCE ROW LEVEL SECURITY;
      ALTER TABLE conversations FORCE ROW LEVEL SECURITY;
      ALTER TABLE messages FORCE ROW LEVEL SECURITY;
    `);
  }
}