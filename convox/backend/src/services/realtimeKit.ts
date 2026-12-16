/**
 * Cloudflare RealtimeKit broker.
 *
 * RealtimeKit is Cloudflare's WebRTC meetings product: the backend creates a
 * meeting and per-participant auth tokens over the Cloudflare REST API, and
 * browsers join with the RealtimeKit SDK/UI kit (which includes audio,
 * video, chat and SCREEN SHARING via getDisplayMedia — `meeting.self.
 * enableScreenShare()`, surfaced in the prebuilt `rtk-meeting` UI control
 * bar when the participant's preset allows it).
 *
 * Config (platform-level, env — set by ops, never by workspaces):
 *   CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN (Realtime permission),
 *   REALTIMEKIT_APP_ID, REALTIMEKIT_PRESET_HOST, REALTIMEKIT_PRESET_PARTICIPANT
 * Presets are defined in the RealtimeKit dashboard (or via Presets API) and
 * carry the media permissions (camera/mic/screenshare/chat) per role.
 */
import type { Pool } from 'pg';
import { logger } from '../config/logger';

export interface RealtimeKitConfig {
  accountId: string;
  apiToken: string;
  appId: string;
  presetHost: string;
  presetParticipant: string;
}

export function getRealtimeKitConfig(): RealtimeKitConfig {
  return {
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID || '',
    apiToken: process.env.CLOUDFLARE_API_TOKEN || '',
    appId: process.env.REALTIMEKIT_APP_ID || '',
    presetHost: process.env.REALTIMEKIT_PRESET_HOST || 'group_call_host',
    presetParticipant: process.env.REALTIMEKIT_PRESET_PARTICIPANT || 'group_call_participant',
  };
}

export function realtimeKitConfigured(cfg: RealtimeKitConfig = getRealtimeKitConfig()): boolean {
  return Boolean(cfg.accountId && cfg.apiToken && cfg.appId);
}

/**
 * Resolve config: Services UI settings (platform_settings
 * `integration.realtimekit`) win; env vars are the ops fallback.
 */
export async function loadRealtimeKitConfig(pg: Pool): Promise<RealtimeKitConfig> {
  const envCfg = getRealtimeKitConfig();
  try {
    const { rows } = await pg.query<{ value: unknown }>(
      "SELECT value FROM platform_settings WHERE key = 'integration.realtimekit' LIMIT 1",
    );
    let raw: unknown = rows[0]?.value;
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw); } catch { raw = null; }
    }
    const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    // Super admin can switch RealtimeKit off in Services without erasing
    // the saved credentials: active:false disables the platform integration.
    if (raw && typeof raw === 'object' && rec.active === false) {
      return {
        accountId: '', apiToken: '', appId: '',
        presetHost: envCfg.presetHost, presetParticipant: envCfg.presetParticipant,
      };
    }
    const str = (v: unknown): string => (typeof v === 'string' && v.trim() ? v.trim() : '');
    return {
      accountId: str(rec.accountId) || envCfg.accountId,
      apiToken: str(rec.apiToken) || envCfg.apiToken,
      appId: str(rec.appId) || envCfg.appId,
      presetHost: str(rec.presetHost) || envCfg.presetHost,
      presetParticipant: str(rec.presetParticipant) || envCfg.presetParticipant,
    };
  } catch {
    return envCfg;
  }
}

export async function realtimeKitConfiguredAsync(pg: Pool): Promise<boolean> {
  return realtimeKitConfigured(await loadRealtimeKitConfig(pg));
}

const CF_API = 'https://api.cloudflare.com/client/v4';

async function cfPost(cfg: RealtimeKitConfig, path: string, body: Record<string, unknown>): Promise<{ id: string; token?: string }> {
  const res = await fetch(`${CF_API}/accounts/${cfg.accountId}/realtime/kit/${cfg.appId}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.apiToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    success?: boolean;
    data?: { id?: string; token?: string };
    errors?: Array<{ message?: string }>;
  };
  if (!res.ok || !json.success || !json.data?.id) {
    const detail = json.errors?.map((e) => e.message).filter(Boolean).join('; ') || `Cloudflare API ${res.status}`;
    throw new Error(`RealtimeKit request failed: ${detail}`);
  }
  return { id: json.data.id, token: json.data.token };
}

/** Create a meeting room; returns its meeting id. */
export async function createRealtimeKitMeeting(
  title: string,
  cfg: RealtimeKitConfig = getRealtimeKitConfig(),
): Promise<string> {
  const meeting = await cfPost(cfg, '/meetings', { title: title.slice(0, 120) });
  logger.info({ meetingId: meeting.id }, 'RealtimeKit meeting created');
  return meeting.id;
}

/** Add a participant; returns their join authToken (valid per preset/token window). */
export async function addRealtimeKitParticipant(
  meetingId: string,
  opts: { customParticipantId: string; name: string; presetName: string },
  cfg: RealtimeKitConfig = getRealtimeKitConfig(),
): Promise<{ participantId: string; authToken: string }> {
  const participant = await cfPost(cfg, `/meetings/${meetingId}/participants`, {
    custom_participant_id: opts.customParticipantId,
    preset_name: opts.presetName,
    name: opts.name.slice(0, 120),
  });
  if (!participant.token) {
    throw new Error('RealtimeKit did not return a participant token');
  }
  return { participantId: participant.id, authToken: participant.token };
}
