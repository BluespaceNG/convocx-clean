/**
 * Storage metering (Mixpost WorkspaceStorage parity, adapted): used bytes
 * = sum of attachment sizes stored on messages in the workspace.
 * Sizes come from metadata.attachments[].fileSize when recorded at upload
 * time; legacy data-URL attachments are estimated (base64 length × 0.75).
 * Proxied (SeaweedFS) URLs without a recorded size count as 0 — metering
 * is best-effort legacy accounting, exact for everything ConvoCX stores
 * through its own upload path.
 */
import type { Pool } from 'pg';
import { logger } from '../config/logger';

export async function getStorageUsedBytes(
  pg: Pool,
  accountId: string,
  workspaceId: string | null,
): Promise<number> {
  try {
    const { rows } = await pg.query<{ bytes: string | number }>(
      `SELECT COALESCE(SUM(
         CASE
           WHEN (a.value->>'fileSize') ~ '^[0-9]+$' THEN (a.value->>'fileSize')::bigint
           WHEN a.value->>'dataUrl' LIKE 'data:%' THEN (length(a.value->>'dataUrl') * 3 / 4)::bigint
           ELSE 0
         END), 0) AS bytes
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       CROSS JOIN LATERAL jsonb_array_elements(COALESCE(m.metadata->'attachments', '[]'::jsonb)) a
       WHERE c.account_id = $1 AND c.workspace_id IS NOT DISTINCT FROM $2::uuid`,
      [accountId, workspaceId],
    );
    return Number(rows[0]?.bytes ?? 0);
  } catch (err) {
    logger.warn({ err }, 'Storage usage metering failed; treating as 0');
    return 0;
  }
}
