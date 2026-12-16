/**
 * Notification sound tones. Generated with the Web Audio API so no audio
 * assets are needed and the user can preview/select per event type in
 * Notifications settings. Preference keys are persisted in user_prefs via
 * /api/auth/me/notification-prefs and mirrored to localStorage for instant
 * playback in the inbox WebSocket handler.
 */
export type NotificationToneId = 'none' | 'chime' | 'bell' | 'ding' | 'pop' | 'alert' | 'soft';

export const NOTIFICATION_TONES: Array<{ id: NotificationToneId; label: string }> = [
  { id: 'none', label: 'None (silent)' },
  { id: 'chime', label: 'Chime' },
  { id: 'bell', label: 'Bell' },
  { id: 'ding', label: 'Ding' },
  { id: 'pop', label: 'Pop' },
  { id: 'alert', label: 'Alert' },
  { id: 'soft', label: 'Soft ping' },
];

const TONE_PATTERNS: Record<Exclude<NotificationToneId, 'none'>, Array<{ freq: number; at: number; dur: number; gain?: number }>> = {
  chime: [{ freq: 880, at: 0, dur: 0.14 }, { freq: 1174.66, at: 0.13, dur: 0.18 }],
  bell: [{ freq: 1567.98, at: 0, dur: 0.26 }, { freq: 2093, at: 0.02, dur: 0.18, gain: 0.35 }],
  ding: [{ freq: 1046.5, at: 0, dur: 0.22 }],
  pop: [{ freq: 520, at: 0, dur: 0.06 }, { freq: 780, at: 0.04, dur: 0.07 }],
  alert: [{ freq: 660, at: 0, dur: 0.12 }, { freq: 660, at: 0.17, dur: 0.12 }, { freq: 880, at: 0.34, dur: 0.16 }],
  soft: [{ freq: 659.25, at: 0, dur: 0.3, gain: 0.25 }],
};

export function isNotificationTone(value: unknown): value is NotificationToneId {
  return value === 'none' || (typeof value === 'string' && value in TONE_PATTERNS);
}

export function playNotificationTone(tone: unknown): void {
  const id = isNotificationTone(tone) ? tone : 'chime';
  if (id === 'none') return;
  try {
    const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    const ctx = new AudioCtor();
    const now = ctx.currentTime;
    for (const note of TONE_PATTERNS[id]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = note.freq;
      const peak = note.gain ?? 0.5;
      gain.gain.setValueAtTime(0, now + note.at);
      gain.gain.linearRampToValueAtTime(peak, now + note.at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.at + note.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.at);
      osc.stop(now + note.at + note.dur + 0.02);
    }
    window.setTimeout(() => { void ctx.close().catch(() => undefined); }, 900);
  } catch {
    /* audio unavailable / blocked before user gesture — silent */
  }
}
