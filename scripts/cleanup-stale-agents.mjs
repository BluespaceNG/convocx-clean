#!/usr/bin/env node

const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
const GRACE_PERIOD_MS = 5 * 60 * 1000;

import postgres from "postgres";

const sql = postgres({
  host: process.env.PGHOST || "localhost",
  port: parseInt(process.env.PGPORT || "54329"),
  database: process.env.PGDATABASE || "paperclip",
  username: process.env.PGUSER || "paperclip",
  password: process.env.PGPASSWORD || "paperclip",
  idle_timeout: 10,
  max: 2,
});

async function main() {
  const now = new Date();
  const staleCutoff = new Date(now.getTime() - STALE_AFTER_MS);

  const staleAgents = await sql`
    SELECT id, name, role, status, updated_at, last_heartbeat_at
    FROM agents
    WHERE status NOT IN ('terminated', 'paused')
      AND (
        (last_heartbeat_at IS NULL AND updated_at < ${staleCutoff})
        OR
        (last_heartbeat_at < ${staleCutoff})
      )
    ORDER BY updated_at ASC
  `;

  console.log(`[${now.toISOString()}] Found ${staleAgents.length} stale agents (no activity since before ${staleCutoff.toISOString()})`);

  for (const agent of staleAgents) {
    console.log(`  Terminating ${agent.name} (${agent.role}, ${agent.status}) — last heartbeat: ${agent.last_heartbeat_at?.toISOString() ?? "never"}, updated: ${agent.updated_at?.toISOString()}`);

    await sql`
      UPDATE agents
      SET status = 'terminated', updated_at = ${now}
      WHERE id = ${agent.id} AND status NOT IN ('terminated', 'paused')
    `;

    console.log(`  -> Done`);
  }

  console.log(`[${new Date().toISOString()}] Cleanup complete.`);

  await sql.end();
}

main().catch((err) => {
  console.error(`[cleanup] Fatal error: ${err.message}`);
  process.exit(1);
});
