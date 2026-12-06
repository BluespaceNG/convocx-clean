import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { get } from '../api/client';
import type { Channel, Conversation, PaginatedResponse } from '../api/types';
import { relativeTime } from '../utils/time';
import '../styles/analytics.css';

type Range = 7 | 30;

interface Bucket {
  label: string;
  value: number;
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function conversationDate(c: Conversation): number {
  const ts = c.last_message_at ?? c.created_at;
  const t = new Date(ts).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function bucketize(conversations: Conversation[], days: Range): Bucket[] {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  if (days === 7) {
    const buckets: Bucket[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000);
      buckets.push({ label: DAY_LABELS[d.getDay()], value: 0 });
    }
    for (const c of conversations) {
      const t = conversationDate(c);
      if (!t) continue;
      const idx = 6 - Math.floor((now.getTime() - new Date(t).setHours(0, 0, 0, 0)) / 86400000);
      if (idx >= 0 && idx < 7) buckets[idx].value++;
    }
    return buckets;
  }
  // 30 days → 10 buckets of 3 days each
  const buckets: Bucket[] = [];
  for (let i = 9; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 3 * 86400000);
    buckets.push({ label: `${d.getMonth() + 1}/${d.getDate()}`, value: 0 });
  }
  for (const c of conversations) {
    const t = conversationDate(c);
    if (!t) continue;
    const daysAgo = Math.floor((now.getTime() - new Date(t).setHours(0, 0, 0, 0)) / 86400000);
    const idx = 9 - Math.floor(daysAgo / 3);
    if (idx >= 0 && idx < 10) buckets[idx].value++;
  }
  return buckets;
}

function platformLabel(platform: string): string {
  if (!platform) return 'Other';
  if (platform === 'twitter') return 'Twitter/X';
  return platform.charAt(0).toUpperCase() + platform.slice(1);
}

const ACTIVITY_ICON_CLASS: Record<string, string> = {
  whatsapp: 'wa',
  email: 'cn',
  telegram: 'cn',
};

const BAR_CLASS: Record<string, string> = {
  whatsapp: 'bar-wa',
  telegram: 'bar-tg',
  email: 'bar-em',
  twitter: 'bar-tw',
};

const ICONS = {
  chat: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>,
  clock: <><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></>,
  check: <><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></>,
  star: <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>,
  calendar: <><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></>,
  chevronDown: <polyline points="6 9 12 15 18 9"/>,
  download: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></>,
  up: <polyline points="18 15 12 9 6 15"/>,
  down: <polyline points="6 9 12 15 18 15"/>,
  empty: <><path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/></>,
  error: <><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></>,
};

function Svg({ children, size = 16 }: { children: React.ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export function AnalyticsPage() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<Range>(7);
  const [rangeOpen, setRangeOpen] = useState(false);

  const fetchData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const [convos, chans] = await Promise.all([
        get<PaginatedResponse<Conversation>>('/conversations?archived=false', token),
        get<{ channels: Channel[] }>('/channels', token),
      ]);
      setConversations(convos.data);
      setChannels(chans.channels);
    } catch (err: any) {
      setError(err.message || 'Failed to load analytics');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const stats = useMemo(() => {
    const cutoff = Date.now() - range * 86400000;
    const inRange = conversations.filter((c) => conversationDate(c) >= cutoff);
    const closed = inRange.filter((c) => c.status === 'closed').length;
    const open = inRange.filter((c) => c.status === 'open').length;
    const resolution = inRange.length ? Math.round((closed / inRange.length) * 1000) / 10 : 0;

    // Week-over-week change for the total (only meaningful at the 7-day range)
    let change: number | null = null;
    if (range === 7) {
      const prevCutoff = cutoff - range * 86400000;
      const prev = conversations.filter((c) => {
        const t = conversationDate(c);
        return t >= prevCutoff && t < cutoff;
      }).length;
      if (prev > 0) change = Math.round(((inRange.length - prev) / prev) * 100);
    }

    return {
      total: inRange.length,
      open,
      resolution,
      activeChannels: channels.filter((c) => c.isActive).length,
      change,
    };
  }, [conversations, channels, range]);

  const buckets = useMemo(() => bucketize(conversations, range), [conversations, range]);
  const maxBucket = Math.max(1, ...buckets.map((b) => b.value));

  const channelBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of conversations) {
      const p = c.channel_platform || 'other';
      counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    const total = conversations.length || 1;
    return Array.from(counts.entries())
      .map(([platform, count]) => ({ platform, count, pct: Math.round((count / total) * 100) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [conversations]);

  const recentActivity = useMemo(() => {
    return conversations
      .slice()
      .sort((a, b) => conversationDate(b) - conversationDate(a))
      .slice(0, 5);
  }, [conversations]);

  const exportCsv = () => {
    const header = 'id,subject,status,channel,participant,last_message_at\n';
    const rows = conversations.map((c) => {
      const name = ((c.participant_data as any)?.name ?? '').replace(/"/g, '""');
      const subject = (c.subject ?? '').replace(/"/g, '""');
      return `"${c.id}","${subject}","${c.status}","${c.channel_platform ?? ''}","${name}","${c.last_message_at ?? ''}"`;
    }).join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `convocx-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  let content: React.ReactNode;
  if (loading) {
    content = (
      <div className="scrollable" aria-busy="true" aria-label="Loading analytics">
        <div className="stat-grid">
          {[0, 1, 2, 3].map((i) => <div className="skeleton skeleton-card" key={i} />)}
        </div>
        <div className="chart-grid">
          <div className="card"><div className="card-header"><div className="skeleton" style={{ width: 160, height: 20 }} /></div><div className="skeleton skeleton-bar" /></div>
          <div className="card"><div className="card-header"><div className="skeleton" style={{ width: 160, height: 20 }} /></div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {[0, 1, 2, 3, 4].map((i) => <div className="skeleton skeleton-item" key={i} />)}
            </div>
          </div>
        </div>
      </div>
    );
  } else if (error) {
    content = (
      <div className="error-state" style={{ display: 'block' }} role="alert">
        <Svg size={48}>{ICONS.error}</Svg>
        <h3>Failed to load analytics</h3>
        <p>There was an error loading your dashboard data.</p>
        <button className="btn-primary-alt" onClick={fetchData}>Retry</button>
      </div>
    );
  } else if (conversations.length === 0) {
    content = (
      <div className="empty-state" style={{ display: 'block' }}>
        <Svg size={64}>{ICONS.empty}</Svg>
        <h3>No data yet</h3>
        <p>Start connecting channels to see analytics</p>
        <button className="btn-primary-alt" style={{ margin: 'var(--space-4) auto 0' }} onClick={() => navigate('/channels')}>Connect a Channel</button>
      </div>
    );
  } else {
    content = (
      <div className="scrollable">
        <div className="stat-grid">
          <div className="stat-card">
            <div className="stat-icon primary"><Svg size={22}>{ICONS.chat}</Svg></div>
            <div className="stat-value">{stats.total.toLocaleString()}</div>
            <div className="stat-label">Total Conversations</div>
            {stats.change !== null && (
              <div className={`stat-change ${stats.change >= 0 ? 'up' : 'down'}`}>
                <Svg size={14}>{stats.change >= 0 ? ICONS.up : ICONS.down}</Svg>{Math.abs(stats.change)}%
              </div>
            )}
          </div>
          <div className="stat-card">
            <div className="stat-icon accent"><Svg size={22}>{ICONS.clock}</Svg></div>
            <div className="stat-value">{stats.open.toLocaleString()}</div>
            <div className="stat-label">Open Conversations</div>
          </div>
          <div className="stat-card">
            <div className="stat-icon green"><Svg size={22}>{ICONS.check}</Svg></div>
            <div className="stat-value">{stats.resolution}%</div>
            <div className="stat-label">Resolution Rate</div>
          </div>
          <div className="stat-card">
            <div className="stat-icon amber"><Svg size={22}>{ICONS.star}</Svg></div>
            <div className="stat-value">{stats.activeChannels}</div>
            <div className="stat-label">Active Channels</div>
          </div>
        </div>

        <div className="chart-grid">
          <div className="card">
            <div className="card-header">
              <div className="card-title">Conversation Volume</div>
              <div className="card-subtitle">Last {range} days</div>
            </div>
            <div className="bar-chart" role="img" aria-label={`Conversation volume for the last ${range} days`}>
              <div className="chart-line" style={{ top: '25%' }} /><div className="chart-line" style={{ top: '50%' }} /><div className="chart-line" style={{ top: '75%' }} />
              {buckets.map((b, i) => (
                <div className="bar-group" key={i}>
                  <div className="bar"><div className="bar-fill" data-val={b.value} style={{ height: `${Math.round((b.value / maxBucket) * 100)}%` }} /></div>
                  <div className="bar-label">{b.label}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div className="card-title">Channel Breakdown</div>
              <div className="card-subtitle">By conversation volume</div>
            </div>
            <div className="channel-breakdown">
              {channelBreakdown.map((row) => (
                <div className="channel-row" key={row.platform}>
                  <span className="channel-row-label">{platformLabel(row.platform)}</span>
                  <div className="channel-bar-track">
                    <div
                      className={`channel-bar-fill ${BAR_CLASS[row.platform] ?? ''}`}
                      style={BAR_CLASS[row.platform] ? { width: `${row.pct}%` } : { width: `${row.pct}%`, background: `var(--color-channel-${row.platform}, var(--color-neutral-400))` }}
                    />
                  </div>
                  <span className="channel-row-value">{row.pct}%</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="card" style={{ marginBottom: 0 }}>
          <div className="card-header"><div className="card-title">Recent Activity</div></div>
          {recentActivity.map((c) => {
            const name = (c.participant_data as any)?.name ?? c.subject ?? 'Unknown';
            const platform = c.channel_platform || 'other';
            return (
              <div className="activity-item" key={c.id}>
                <div className={`activity-icon ${ACTIVITY_ICON_CLASS[platform] ?? 'tm'}`}><Svg>{ICONS.chat}</Svg></div>
                <div className="activity-text">
                  <div className="activity-desc">Conversation with <strong>{name}</strong> via {platformLabel(platform)}</div>
                  <div className="activity-time">{relativeTime(c.last_message_at ?? c.created_at)}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="page-analytics">
      <main className="main-content">
        <header className="page-header">
          <h1 className="page-title">Analytics</h1>
          <div className="header-actions">
            <div style={{ position: 'relative' }}>
              <button className="btn-dropdown" aria-haspopup="true" aria-expanded={rangeOpen} onClick={() => setRangeOpen((v) => !v)}>
                <Svg>{ICONS.calendar}</Svg>
                Last {range} days
                <Svg size={14}>{ICONS.chevronDown}</Svg>
              </button>
              {rangeOpen && (
                <div role="menu" style={{
                  position: 'absolute', top: '100%', right: 0, marginTop: 'var(--space-1)',
                  background: 'var(--bg-surface-raised)', border: '1px solid var(--border-default)',
                  borderRadius: 'var(--radius-md)', boxShadow: 'var(--shadow-lg)', zIndex: 'var(--z-dropdown)', minWidth: 140, overflow: 'hidden',
                }}>
                  {([7, 30] as Range[]).map((r) => (
                    <button
                      key={r}
                      role="menuitem"
                      className="btn-dropdown"
                      style={{ width: '100%', border: 'none', borderRadius: 0, justifyContent: 'flex-start' }}
                      onClick={() => { setRange(r); setRangeOpen(false); }}
                    >
                      Last {r} days
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button className="btn-primary-alt" onClick={exportCsv} disabled={conversations.length === 0}>
              <Svg>{ICONS.download}</Svg>
              Export
            </button>
          </div>
        </header>
        {content}
      </main>
    </div>
  );
}
