/**
 * OAuth channel upsert (duplicate-handle fix).
 *
 * Bug: every OAuth callback INSERTed a fresh channel row, so reconnecting
 * the same asset duplicated it (Meta Tester account showed one Page as 3
 * facebook + 4 instagram rows). Mixpost parity: an account connects to a
 * provider once — reconnect refreshes the existing connection.
 *
 * Rule: if the account already has an OAuth channel of the same platform
 * with the same provider identity, UPDATE it (new tokens/metadata/name,
 * clear errors) instead of inserting. Identity key depends on platform:
 * pageId (meta), phoneNumberId (whatsapp), gmailAddress (gmail); platforms
 * without a stored identity yet (x, tiktok) dedupe at platform level.
 */
import type { Pool, PoolClient } from 'pg';

export interface UpsertOAuthChannelInput {
  client: Pool | PoolClient;
  accountId: string;
  workspaceId: string | null;
  platform: string;
  name: string;
  metadata: Record<string, unknown>;
  encryptedCredentials: Record<string, unknown>;
  /** Metadata field that uniquely identifies the connected asset, if any. */
  identityKey?: string;
}

export async function upsertOAuthChannel(input: UpsertOAuthChannelInput): Promise<void> {
  const { client, accountId, workspaceId, platform, name, metadata, encryptedCredentials, identityKey } = input;

  const identityValue = identityKey && metadata[identityKey] != null && metadata[identityKey] !== ''
    ? String(metadata[identityKey])
    : null;

  const existing = await client.query<{ id: string }>(
    `SELECT id FROM channels
     WHERE account_id = $1
       AND platform = $2
       AND platform_metadata->>'oauth' = 'true'
       AND ($3::text IS NULL OR platform_metadata->>$4 = $3)
     ORDER BY created_at
     LIMIT 1
     FOR UPDATE`,
    [accountId, platform, identityValue, identityKey ?? ''],
  );

  if (existing.rows.length > 0) {
    await client.query(
      `UPDATE channels
       SET name = $1, platform_metadata = $2, credentials = $3, is_active = true,
           connection_status = 'connected', connection_error = NULL,
           last_connected_at = NOW(), updated_at = NOW()
       WHERE id = $4`,
      [name, JSON.stringify(metadata), JSON.stringify(encryptedCredentials), existing.rows[0].id],
    );
    return;
  }

  await client.query(
    `INSERT INTO channels (name, platform, platform_metadata, credentials, is_active, connection_status, account_id, workspace_id)
     VALUES ($1, $2, $3, $4, true, 'connected', $5, $6)`,
    [name, platform, JSON.stringify(metadata), JSON.stringify(encryptedCredentials), accountId, workspaceId],
  );
}
