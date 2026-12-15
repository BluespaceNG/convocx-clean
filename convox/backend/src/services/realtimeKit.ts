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

export function realtimeKitConfigured(): boolean {
  const c = getRealtimeKitConfig();
  return Boolean(c.accountId && c.apiToken && c.appId);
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
export async function createRealtimeKitMeeting(title: string): Promise<string> {
  const cfg = getRealtimeKitConfig();
  const meeting = await cfPost(cfg, '/meetings', { title: title.slice(0, 120) });
  logger.info({ meetingId: meeting.id }, 'RealtimeKit meeting created');
  return meeting.id;
}

/** Add a participant; returns their join authToken (valid per preset/token window). */
export async function addRealtimeKitParticipant(
  meetingId: string,
  opts: { customParticipantId: string; name: string; presetName: string },
): Promise<{ participantId: string; authToken: string }> {
  const cfg = getRealtimeKitConfig();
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
