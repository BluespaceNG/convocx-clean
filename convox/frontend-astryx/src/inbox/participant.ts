import type { Conversation } from './types';

/** Best available customer photo from platform participant data / CRM link. */
export function participantAvatar(c: Conversation | null | undefined): string | undefined {
  if (!c) return undefined;
  const pd = (c.participant_data ?? {}) as Record<string, unknown>;
  const keys = ['contactAvatar', 'avatarUrl', 'avatar_url', 'avatar', 'profilePictureUrl', 'profile_picture_url', 'thumbnail'];
  for (const key of keys) {
    const v = pd[key];
    if (typeof v !== 'string') continue;
    const s = v.trim();
    if (!s) continue;
    if (/^(https?:\/\/|data:image\/|\/)/i.test(s)) return s;
  }
  return undefined;
}
