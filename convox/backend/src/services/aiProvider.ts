/**
 * Resolve the OpenAI API key for an account: a workspace's own connected
 * OpenAI integration key wins, then the super-admin platform fallback key
 * (Services → Platform OAuth apps, respecting the active toggle), then the
 * OPENAI_API_KEY env fallback. Used by all AI drafting routes so Brand
 * Voice + AI settings actually work once an admin/workspace connects OpenAI.
 */
import type { Pool } from 'pg';
import { decryptCredentials } from '../utils/crypto';
import { getPlatformIntegrationConfig, platformApiKeyConfigured } from './integrations';

export async function resolveOpenAiKey(pg: Pool, accountId: string | null | undefined): Promise<string> {
  if (accountId) {
    try {
      const { rows } = await pg.query<{ credentials: Record<string, unknown> }>(
        "SELECT credentials FROM workspace_integrations WHERE account_id = $1 AND provider = 'openai' AND status = 'connected' LIMIT 1",
        [accountId],
      );
      if (rows[0]?.credentials) {
        const creds = decryptCredentials(rows[0].credentials) as { apiKey?: string };
        if (typeof creds.apiKey === 'string' && creds.apiKey.trim()) return creds.apiKey.trim();
      }
    } catch { /* workspace integration lookup best-effort */ }
  }
  try {
    const platform = await getPlatformIntegrationConfig(pg, 'openai');
    if (platformApiKeyConfigured(platform) && platform.apiKey) return platform.apiKey;
  } catch { /* platform lookup best-effort */ }
  return process.env.OPENAI_API_KEY || '';
}
