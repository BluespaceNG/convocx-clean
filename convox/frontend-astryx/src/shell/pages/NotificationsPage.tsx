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
import type { Conversation } from '../../inbox/types';
import './pages.css';

const PREFS_KEY = 'convox.notification-prefs';

interface Prefs {
  newConversation: boolean;
  assignedToMe: boolean;
  replies: boolean;
  campaignResults: boolean;
  emailDigest: boolean;
}

const DEFAULT_PREFS: Prefs = {
  newConversation: true,
  assignedToMe: true,
  replies: false,
  campaignResults: true,
  emailDigest: false,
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

const PREF_ROWS: { key: keyof Prefs; label: string; desc: string }[] = [
  { key: 'newConversation', label: 'New conversations', desc: 'Notify when a new conversation starts on any channel.' },
  { key: 'assignedToMe', label: 'Assigned to me', desc: 'Notify when a conversation is assigned to you.' },
  { key: 'replies', label: 'Customer replies', desc: 'Notify on every inbound reply in conversations you follow.' },
  { key: 'campaignResults', label: 'Campaign results', desc: 'Notify when a broadcast finishes sending.' },
  { key: 'emailDigest', label: 'Daily email digest', desc: 'One email each morning with unread activity.' },
];

export function NotificationsPage(_props: NotificationsPageProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(readPrefs);
  const [mentions, setMentions] = useState<Array<{ id: string; conversation_id: string; body: string | null; created_at: string; sender_name: string | null; conversation_subject: string | null; channel_platform: string | null }>>([]);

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

  const toggle = (key: keyof Prefs) => {
    setPrefs((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        // storage unavailable
      }
      void api.saveNotificationPrefs(next as unknown as Record<string, boolean>).catch(() => {});
      return next;
    });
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

      <section className="ccx-notifications__prefs">
        <h2 className="ccx-templates__wa-title">Notification preferences</h2>
        <p className="ccx-channels__cred-desc">Saved on this device.</p>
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
    </div>
  </div>
  );
}
