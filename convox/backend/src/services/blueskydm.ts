/**
 * Bluesky DMs via chat.bsky (AT Protocol).
 * Auth: app password WITH the "direct messages" grant (baked in at creation;
 * without it every call fails "Bad token scope"). Proxied via PDS with the
 * atproto-proxy header. Inbound = ~5min poller over chat.bsky.convo.listConvos
 * (no webhooks); outbound = sendMessage. No attachments/reactions/edits.
 */
import { config } from '../config';
import { logger } from '../config/logger';

const PDS = 'https://bsky.social';

export function isBlueskyConfigured(): boolean {
  return Boolean(config.bluesky.handle && config.bluesky.appPassword);
}

interface Session {
  accessJwt: string;
  did: string;
}

async function createSession(): Promise<Session | null> {
  if (!isBlueskyConfigured()) return null;
  try {
    const res = await fetch(`${PDS}/xrpc/com.atproto.server.createSession`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: config.bluesky.handle, password: config.bluesky.appPassword }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      logger.error({ status: res.status, body: body.slice(0, 300) }, 'Bluesky session failed (check DM grant on app password)');
      return null;
    }
    const json = (await res.json().catch(() => null)) as { accessJwt?: string; did?: string } | null;
    if (!json?.accessJwt || !json?.did) return null;
    return { accessJwt: json.accessJwt, did: json.did };
  } catch (err) {
    logger.error({ err }, 'Bluesky session request failed');
    return null;
  }
}

export interface BlueskyConvo {
  convoId: string;
  members: string[];
  unreadCount: number;
  lastMessageAt?: string;
}

export interface BlueskyMessage {
  id: string;
  convoId: string;
  senderDid: string;
  text: string;
  sentAt: string;
}

export async function listBlueskyConvos(session: Session, limit = 50): Promise<BlueskyConvo[]> {
  const qs = new URLSearchParams({ limit: String(Math.min(Math.max(limit, 1), 100)) });
  const res = await fetch(`${PDS}/xrpc/chat.bsky.convo.listConvos?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${session.accessJwt}`, 'atproto-proxy': 'did:web:api.bsky.chat#bsky_chat' },
  });
  if (!res.ok) return [];
  const json = (await res.json().catch(() => null)) as {
    convos?: Array<{ id?: string; members?: Array<{ did?: string; displayName?: string }>; unreadCount?: number; lastMessage?: { sentAt?: string } }>;
  } | null;
  return (json?.convos ?? []).map((c) => ({
    convoId: String(c.id ?? ''),
    members: (c.members ?? []).map((m) => String(m.displayName ?? m.did ?? '')).filter(Boolean),
    unreadCount: Number(c.unreadCount ?? 0),
    lastMessageAt: c.lastMessage?.sentAt,
  })).filter((c) => c.convoId);
}

export async function getBlueskyMessages(session: Session, convoId: string, limit = 50): Promise<BlueskyMessage[]> {
  const qs = new URLSearchParams({ convoId, limit: String(Math.min(Math.max(limit, 1), 100)) });
  const res = await fetch(`${PDS}/xrpc/chat.bsky.convo.getMessages?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${session.accessJwt}`, 'atproto-proxy': 'did:web:api.bsky.chat#bsky_chat' },
  });
  if (!res.ok) return [];
  const json = (await res.json().catch(() => null)) as {
    messages?: Array<{ id?: string; rev?: string; sender?: { did?: string }; text?: string; sentAt?: string }>;
  } | null;
  return (json?.messages ?? []).map((m) => ({
    id: String(m.id ?? m.rev ?? ''),
    convoId,
    senderDid: String(m.sender?.did ?? ''),
    text: String(m.text ?? ''),
    sentAt: String(m.sentAt ?? new Date().toISOString()),
  })).filter((m) => m.id && m.text);
}

export async function sendBlueskyMessage(text: string, convoId?: string, memberDid?: string): Promise<{ id?: string; error?: string }> {
  const session = await createSession();
  if (!session) return { error: 'Bluesky not configured or session failed' };
  try {
    let target = convoId;
    if (!target && memberDid) {
      const qs = new URLSearchParams({ members: memberDid });
      const r = await fetch(`${PDS}/xrpc/chat.bsky.convo.getConvoForMembers?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${session.accessJwt}`, 'atproto-proxy': 'did:web:api.bsky.chat#bsky_chat' },
      });
      const j = (await r.json().catch(() => null)) as { convo?: { id?: string } } | null;
      target = j?.convo?.id;
    }
    if (!target) return { error: 'No conversation (need convoId or member DID)' };
    const res = await fetch(`${PDS}/xrpc/chat.bsky.convo.sendMessage`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.accessJwt}`, 'atproto-proxy': 'did:web:api.bsky.chat#bsky_chat', 'Content-Type': 'application/json' },
      body: JSON.stringify({ convoId: target, message: { text } }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { error: `Bluesky send failed: ${res.status} ${body.slice(0, 120)}` };
    }
    const json = (await res.json().catch(() => ({}))) as { id?: string };
    return { id: json.id };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Bluesky send failed' };
  }
}

/** Poller entry: session + convos + messages, best-effort. */
export async function pollBlueskyInbox(limit = 30): Promise<Array<{ convo: BlueskyConvo; messages: BlueskyMessage[] }>> {
  const session = await createSession();
  if (!session) return [];
  const convos = await listBlueskyConvos(session, limit).catch(() => []);
  const out: Array<{ convo: BlueskyConvo; messages: BlueskyMessage[] }> = [];
  for (const convo of convos.slice(0, 20)) {
    const messages = await getBlueskyMessages(session, convo.convoId, 30).catch(() => []);
    out.push({ convo, messages });
  }
  return out;
}
