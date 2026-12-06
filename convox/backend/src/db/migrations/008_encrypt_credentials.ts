import { Pool } from 'pg';
import { encryptCredentials } from '../../utils/crypto';
import { logger } from '../../config/logger';

export async function up(pool: Pool): Promise<void> {
  const { rows } = await pool.query<{ id: string; credentials: Record<string, unknown> }>(
    `SELECT id, credentials FROM channels WHERE credentials IS NOT NULL AND credentials::text != '{}'`,
  );

  let encrypted = 0;
  let skipped = 0;

  for (const row of rows) {
    if (row.credentials._enc) {
      skipped++;
      continue;
    }

    const plaintext = row.credentials;
    const encryptedCredentials = encryptCredentials(plaintext);
    await pool.query(
      'UPDATE channels SET credentials = $1, updated_at = NOW() WHERE id = $2',
      [JSON.stringify(encryptedCredentials), row.id],
    );
    encrypted++;
  }

  logger.info(
    { encrypted, skipped },
    'Encrypt credentials migration: complete',
  );
}
