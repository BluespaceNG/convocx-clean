/**
 * Notifications — workspace activity + per-channel notification preferences.
 *
 * The feed derives from real workspace data (latest conversations across
 * channels) so it shows actual activity; preferences persist server-side
 * per user (/api/auth/me/notification-prefs) with a browser seed fallback.
 */
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import { pushSupported, getExistingSubscription, enablePush, disablePush } from '../../inbox/pushSubscribe';
import { NOTIFICATION_TONES, playNotificationTone, type NotificationToneId } from '../../inbox/notificationTones';
import type { Conversation } from '../../inbox/types';
import './pages.css';

const PREFS_KEY = 'convox.notification-prefs';

interface Prefs {
  newConversation: boolean;
  assignedToMe: boolean;
  replies: boolean;
  campaignResults: boolean;
  emailDigest: boolean;
  unreadReminders: boolean;
  newMessageTone: NotificationToneId;
  mentionTone: NotificationToneId;
  assignmentTone: NotificationToneId;
  campaignTone: NotificationToneId;
  unreadReminderTone: NotificationToneId;
}

const DEFAULT_PREFS: Prefs = {
  newConversation: true,
  assignedToMe: true,
  replies: false,
  campaignResults: true,
  emailDigest: false,
  unreadReminders: true,
  newMessageTone: 'chime',
  mentionTone: 'bell',
  assignmentTone: 'ding',
  campaignTone: 'soft',
  unreadReminderTone: 'soft',
};

function readPrefs(): Prefs {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') };
  } catch {
    return DEFAULT_PREFS;
  }
}

export interface NotificationsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

type BooleanPrefKey = 'newConversation' | 'assignedToMe' | 'replies' | 'campaignResults' | 'emailDigest' | 'unreadReminders';
type TonePrefKey = 'newMessageTone' | 'mentionTone' | 'assignmentTone' | 'campaignTone' | 'unreadReminderTone';

const PREF_ROWS: { key: BooleanPrefKey; label: string; desc: string }[] = [
  { key: 'newConversation', label: 'New conversations', desc: 'Notify when a new conversation starts on any channel.' },
  { key: 'assignedToMe', label: 'Assigned to me', desc: 'Notify when a conversation is assigned to you.' },
  { key: 'replies', label: 'Customer replies', desc: 'Notify on every inbound reply in conversations you follow.' },
  { key: 'campaignResults', label: 'Campaign results', desc: 'Notify when a broadcast finishes sending.' },
  { key: 'emailDigest', label: 'Daily email digest', desc: 'One email each morning with unread activity.' },
  { key: 'unreadReminders', label: 'Unread reminder sound', desc: 'A quiet reminder every 3 minutes while unread messages are waiting and the tab is in the background.' },
];

const TONE_ROWS: { key: TonePrefKey; label: string; desc: string }[] = [
  { key: 'newMessageTone', label: 'New message', desc: 'Plays in the browser when a new inbound message arrives.' },
  { key: 'mentionTone', label: 'Mention', desc: 'Plays when a teammate @mentions you in a private note.' },
  { key: 'assignmentTone', label: 'Assignment', desc: 'Plays when a conversation is assigned to you.' },
  { key: 'campaignTone', label: 'Campaign finished', desc: 'Plays when a broadcast finishes sending.' },
  { key: 'unreadReminderTone', label: 'Unread reminder', desc: 'Gentle spaced reminder every 3 minutes while unread messages are still waiting.' },
];

export function NotificationsPage(_props: NotificationsPageProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(readPrefs);
  const [mentions, setMentions] = useState<Array<{ id: string; conversation_id: string; body: string | null; created_at: string; sender_name: string | null; conversation_subject: string | null; channel_platform: string | null }>>([]);
  const [pushState, setPushState] = useState<'unsupported' | 'off' | 'on' | 'busy'>('unsupported');
  const [pushMessage, setPushMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    // Server-persisted prefs win over the browser seed.
    try {
      const { prefs: serverPrefs } = await api.getNotificationPrefs();
      if (serverPrefs && Object.keys(serverPrefs).length) {
        setPrefs({ ...DEFAULT_PREFS, ...(serverPrefs as Partial<Prefs>) });
      }
    } catch { /* local seed remains */ }
    setError(null);
    try {
      const [page, men] = await Promise.all([
        api.listConversations({ limit: 30 }),
        api.listMentions().catch(() => ({ mentions: [] })),
      ]);
      setConversations(page.data ?? []);
      setMentions(men.mentions ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load activity');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!pushSupported()) {
      setPushState('unsupported');
      return;
    }
    let cancelled = false;
    void (async () => {
      const sub = await getExistingSubscription();
      if (!cancelled) setPushState(sub ? 'on' : 'off');
    })();
    return () => { cancelled = true; };
  }, []);

  const onEnablePush = async () => {
    setPushState('busy');
    setPushMessage(null);
    try {
      await enablePush();
      setPushState('on');
      setPushMessage('Push is on for this device — new inbound messages will notify you even when ConvoCX is closed.');
    } catch (err: unknown) {
      setPushState('off');
      setPushMessage(err instanceof Error ? err.message : 'Could not enable push notifications.');
    }
  };

  const onDisablePush = async () => {
    setPushState('busy');
    setPushMessage(null);
    try {
      await disablePush();
      setPushState('off');
      setPushMessage('Push is off for this device.');
    } catch (err: unknown) {
      setPushState('off');
      setPushMessage(err instanceof Error ? err.message : 'Could not disable push notifications.');
    }
  };

  const persistPrefs = (next: Prefs) => {
    setPrefs(next);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // storage unavailable
    }
    void api.saveNotificationPrefs(next as unknown as Record<string, unknown>).catch(() => {});
  };

  const toggle = (key: BooleanPrefKey) => {
    persistPrefs({ ...prefs, [key]: !prefs[key] });
  };

  const setTone = (key: TonePrefKey, tone: NotificationToneId) => {
    const next = { ...prefs, [key]: tone };
    persistPrefs(next);
    playNotificationTone(tone);
  };

  const relTime = (iso: string): string => {
    const diff = Date.now() - new Date(iso).getTime();
    const mins = Math.round(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.round(hours / 24)}d ago`;
  };

  return (
    <div className="ccx-templates ccx-page">
      <div className="ccx-page__header" data-testid="ccx-templates-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Notifications</h1>
          <p className="ccx-page__desc">What happened while you were away.</p>
        </div>
      </div>
    <div className="ccx-notifications">
      <div className="ccx-notifications__col">
      <section className="ccx-notifications__feed" data-testid="notifications-mentions">
        <h2 className="ccx-templates__wa-title">Mentions ({mentions.length})</h2>
        <p className="ccx-channels__cred-desc">Private notes where you or your team were @mentioned.</p>
        {mentions.length === 0 ? (
          <div className="ccx-channels__state" data-testid="notifications-mentions-empty">No mentions yet. Teammates can @mention you in private notes.</div>
        ) : (
          <div className="ccx-notifications__list">
            {mentions.map((m) => (
              <button
                type="button"
                key={m.id}
                className="ccx-notifications__row ccx-notifications__row--button"
                onClick={() => {
                  try { sessionStorage.setItem('convox_open_conversation', m.conversation_id); } catch { /* ignore */ }
                  window.location.hash = '#/inbox';
                }}
                data-testid={`notification-mention-${m.id}`}
              >
                <span className="ccx-status ccx-status--pending">@mention</span>
                <span className="ccx-notifications__text">
                  <strong>{m.sender_name || 'A teammate'}</strong> · {(m.body ?? '').slice(0, 120)}
                </span>
                <span className="ccx-notifications__time">{relTime(m.created_at)}</span>
              </button>
            ))}
          </div>
        )}
      </section>
      <section className="ccx-notifications__feed">
        <h2 className="ccx-templates__wa-title">Recent activity</h2>
        {loading ? (
          <div className="ccx-channels__state" data-testid="notifications-loading">Loading activity…</div>
        ) : error ? (
          <div className="ccx-channels__state ccx-channels__state--error" data-testid="notifications-error">
            {error}
            <Button label="Retry" variant="ghost" onClick={() => void load()} />
          </div>
        ) : conversations.length === 0 ? (
          <div className="ccx-channels__state" data-testid="notifications-empty">No activity yet.</div>
        ) : (
          <div className="ccx-notifications__list" data-testid="notifications-feed">
            {conversations.map((c) => {
              const p = (c.participant_data ?? {}) as { name?: string; email?: string };
              const who = p.name || p.email || 'Someone';
              return (
                <div className="ccx-notifications__row" key={c.id} data-testid="notifications-row">
                  <span className={`ccx-status ccx-status--${c.status}`}>{c.status}</span>
                  <span className="ccx-notifications__text">
                    <strong>{who}</strong> · {c.subject || c.channel_name || 'Conversation'} updated
                  </span>
                  <span className="ccx-notifications__time">{relTime(c.updated_at ?? c.created_at)}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      </div>
      <div className="ccx-notifications__col">
      <section className="ccx-notifications__prefs">
        <h2 className="ccx-templates__wa-title">Notification preferences</h2>
        <p className="ccx-channels__cred-desc">Saved to your account.</p>
        <div data-testid="notifications-prefs">
          {PREF_ROWS.map((row) => (
            <label className="ccx-notifications__pref" key={row.key} data-testid={`notifications-pref-${row.key}`}>
              <input
                type="checkbox"
                checked={prefs[row.key]}
                onChange={() => toggle(row.key)}
              />
              <span className="ccx-notifications__pref-text">
                <strong>{row.label}</strong>
                <span>{row.desc}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className="ccx-notifications__prefs" data-testid="notifications-tones">
        <h2 className="ccx-templates__wa-title">Notification sounds</h2>
        <p className="ccx-channels__cred-desc">Choose a tone for each type of alert. Changing a tone previews it immediately.</p>
        <div className="ccx-notifications__tones">
          {TONE_ROWS.map((row) => (
            <div className="ccx-notifications__tone-row" key={row.key} data-testid={`notifications-tone-${row.key}`}>
              <span className="ccx-notifications__pref-text">
                <strong>{row.label}</strong>
                <span>{row.desc}</span>
              </span>
              <select
                className="ccx-templates__wa-select"
                value={prefs[row.key]}
                onChange={(e) => setTone(row.key, e.target.value as NotificationToneId)}
                aria-label={`${row.label} notification tone`}
                data-testid={`notifications-tone-select-${row.key}`}
              >
                {NOTIFICATION_TONES.map((tone) => (
                  <option key={tone.id} value={tone.id}>{tone.label}</option>
                ))}
              </select>
              <Button
                label="Preview"
                variant="ghost"
                size="sm"
                onClick={() => playNotificationTone(prefs[row.key])}
                data-testid={`notifications-tone-preview-${row.key}`}
              />
            </div>
          ))}
        </div>
      </section>

      <section className="ccx-notifications__prefs" data-testid="notifications-push">
        <h2 className="ccx-templates__wa-title">Browser push notifications</h2>
        <p className="ccx-channels__cred-desc">
          Get a system notification for new inbound messages on this device, even when ConvoCX is closed.
          Follows your “New conversations” preference above.
        </p>
        <p className="ccx-channels__cred-desc" data-testid="notifications-push-status">
          {pushState === 'unsupported' && 'Push notifications are not supported in this browser.'}
          {pushState === 'on' && 'Push is on for this device.'}
          {pushState === 'off' && 'Push is off for this device.'}
          {pushState === 'busy' && 'Working…'}
        </p>
        {pushMessage && <p className="ccx-channels__cred-desc" data-testid="notifications-push-message">{pushMessage}</p>}
        <div className="ccx-channels__cred-actions">
          {pushState === 'unsupported' ? null : pushState === 'on' ? (
            <Button label="Turn off push on this device" variant="ghost" size="sm" onClick={() => void onDisablePush()} data-testid="notifications-push-disable" />
          ) : (
            <Button label="Enable push on this device" variant="primary" size="sm" isDisabled={pushState === 'busy'} onClick={() => void onEnablePush()} data-testid="notifications-push-enable" />
          )}
        </div>
      </section>
      </div>
  </div>
  </div>
  );
}

