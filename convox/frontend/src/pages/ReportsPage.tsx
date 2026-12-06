import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { get } from '../api/client';
import type { Channel, Conversation, PaginatedResponse } from '../api/types';
import '../styles/reports.css';

type ReportKind = 'Conversation Summary' | 'Team Performance' | 'Channel Analytics';

const REPORT_CARDS: { kind: ReportKind; desc: string; icon: React.ReactNode }[] = [
  {
    kind: 'Conversation Summary',
    desc: 'Overview of all conversations with volume trends, response times, and resolution rates.',
    icon: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>,
  },
  {
    kind: 'Team Performance',
    desc: 'Agent performance metrics: response time, resolution rate, customer satisfaction by team member.',
    icon: <><circle cx="12" cy="8" r="5"/><path d="M3 21v-2a7 7 0 0 1 7-7h4a7 7 0 0 1 7 7v2"/></>,
  },
  {
    kind: 'Channel Analytics',
    desc: 'Channel-by-channel breakdown: volume, handled vs missed, peak hours.',
    icon: <><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></>,
  },
];

const ICONS = {
  chevronDown: <polyline points="6 9 12 15 18 9"/>,
  plus: <><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></>,
  play: <polygon points="5 3 19 12 5 21 5 3"/>,
  download: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></>,
  file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></>,
  mail: <><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></>,
  sheet: <><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/></>,
  emptyDoc: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></>,
  error: <><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></>,
};

function Svg({ children, size = 16 }: { children: React.ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

function conversationTime(c: Conversation): number {
  const t = new Date(c.last_message_at ?? c.created_at).getTime();
  return Number.isNaN(t) ? 0 : t;
}

// Weekly volume over the last 10 weeks, oldest first.
function weeklyBuckets(conversations: Conversation[]): number[] {
  const buckets = new Array(10).fill(0);
  const now = Date.now();
  for (const c of conversations) {
    const t = conversationTime(c);
    if (!t) continue;
    const weeksAgo = Math.floor((now - t) / (7 * 86400000));
    const idx = 9 - weeksAgo;
    if (idx >= 0 && idx < 10) buckets[idx]++;
  }
  return buckets;
}

export function ReportsPage() {
  const { token } = useAuth();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ReportKind | null>(null);
  const [scheduled, setScheduled] = useState(false);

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
      setError(err.message || 'Failed to load reports');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const metrics = useMemo(() => {
    const total = conversations.length;
    const closed = conversations.filter((c) => c.status === 'closed').length;
    const open = conversations.filter((c) => c.status === 'open').length;
    const resolution = total ? `${Math.round((closed / total) * 1000) / 10}%` : '0%';
    return {
      total: total.toLocaleString(),
      open: open.toLocaleString(),
      resolution,
      activeChannels: String(channels.filter((c) => c.isActive).length),
    };
  }, [conversations, channels]);

  const weekly = useMemo(() => weeklyBuckets(conversations), [conversations]);
  const maxWeekly = Math.max(1, ...weekly);

  const downloadCsv = useCallback(() => {
    const header = 'id,subject,status,channel,participant,last_message_at\n';
    const rows = conversations.map((c) => {
      const name = String((c.participant_data as any)?.name ?? '').replace(/"/g, '""');
      const subject = (c.subject ?? '').replace(/"/g, '""');
      return `"${c.id}","${subject}","${c.status}","${c.channel_platform ?? ''}","${name}","${c.last_message_at ?? ''}"`;
    }).join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `convocx-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [conversations]);

  const emailReport = useCallback(() => {
    const subject = encodeURIComponent(`ConvoCX ${preview ?? 'Report'} — ${new Date().toLocaleDateString()}`);
    const body = encodeURIComponent(
      `Total conversations: ${metrics.total}\nOpen: ${metrics.open}\nResolution rate: ${metrics.resolution}\nActive channels: ${metrics.activeChannels}\n`,
    );
    window.location.href = `mailto:?subject=${subject}&body=${body}`;
  }, [metrics, preview]);

  let content: React.ReactNode;
  if (loading) {
    content = (
      <div className="content-inner" aria-busy="true" aria-label="Loading reports">
        <div>
          <div className="section-title">Quick Reports</div>
          <div className="card-row">
            {[0, 1, 2].map((i) => (
              <div className="report-card" key={i}>
                <div className="skeleton" style={{ width: 40, height: 40 }} />
                <div className="skeleton" style={{ width: '70%', height: 16 }} />
                <div className="skeleton" style={{ width: '100%', height: 32 }} />
                <div className="skeleton" style={{ width: '45%', height: 32 }} />
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="section-title">Saved Reports</div>
          {[200, 220, 180].map((w, i) => (
            <div className="skeleton-row" key={i}>
              <div className="sk-line skeleton" style={{ maxWidth: w }} />
              <div className="sk-line skeleton" style={{ maxWidth: 110 }} />
              <div className="sk-line skeleton" style={{ maxWidth: 130 }} />
            </div>
          ))}
        </div>
      </div>
    );
  } else if (error) {
    content = (
      <div className="state-content visible">
        <div className="error-state" role="alert">
          <Svg size={48}>{ICONS.error}</Svg>
          <h3>Failed to load reports</h3>
          <p>Something went wrong. Please try again later.</p>
          <button className="btn btn-primary" onClick={fetchData}>Retry</button>
        </div>
      </div>
    );
  } else {
    content = (
      <div className="content-inner">
        <div className="metric-row">
          <div className="metric-card"><div className="m-value">{metrics.total}</div><div className="m-label">Total Conversations</div></div>
          <div className="metric-card"><div className="m-value">{metrics.open}</div><div className="m-label">Open Conversations</div></div>
          <div className="metric-card"><div className="m-value">{metrics.resolution}</div><div className="m-label">Resolution Rate</div></div>
          <div className="metric-card"><div className="m-value">{metrics.activeChannels}</div><div className="m-label">Active Channels</div></div>
        </div>

        <div>
          <div className="section-title">Quick Reports</div>
          <div className="card-row">
            {REPORT_CARDS.map((card) => (
              <div className="report-card" key={card.kind}>
                <div className="card-icon"><Svg size={20}>{card.icon}</Svg></div>
                <div className="card-title">{card.kind}</div>
                <div className="card-desc">{card.desc}</div>
                <button className="btn btn-primary" style={{ marginTop: 'auto' }} onClick={() => setPreview(card.kind)}>
                  <Svg>{ICONS.play}</Svg>Generate
                </button>
              </div>
            ))}
          </div>
        </div>

        {preview && (
          <div className="preview-panel open">
            <div className="preview-header">
              <div>
                <div className="preview-title">{preview}</div>
                <div className="preview-meta">Generated: {new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} · Last 10 weeks</div>
              </div>
              <div className="preview-actions">
                <button className="btn btn-outline" style={{ fontSize: 'var(--text-xs)', padding: 'var(--space-1) var(--space-3)' }} onClick={() => window.print()}>
                  <Svg>{ICONS.download}</Svg>PDF
                </button>
                <button className="btn btn-outline" style={{ fontSize: 'var(--text-xs)', padding: 'var(--space-1) var(--space-3)' }} onClick={downloadCsv}>
                  <Svg>{ICONS.file}</Svg>CSV
                </button>
                <button className="btn btn-outline" style={{ fontSize: 'var(--text-xs)', padding: 'var(--space-1) var(--space-3)' }} onClick={emailReport}>
                  <Svg>{ICONS.mail}</Svg>Email
                </button>
              </div>
            </div>
            <div className="progress-bar"><div className="fill" style={{ width: '100%' }} /></div>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Weekly conversation volume</div>
            <div className="preview-chart" role="img" aria-label="Weekly conversation volume chart">
              {weekly.map((v, i) => (
                <div className="preview-bar" key={i} style={{ height: `${Math.max(6, Math.round((v / maxWeekly) * 100))}%` }} title={`${v} conversations`} />
              ))}
            </div>
            <div className="schedule-row">
              <div className="toggle-row">
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>Schedule this report</span>
                <div
                  className={`toggle-switch${scheduled ? ' on' : ''}`}
                  role="switch"
                  aria-checked={scheduled}
                  aria-label="Schedule this report"
                  tabIndex={0}
                  onClick={() => setScheduled((v) => !v)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { setScheduled((v) => !v); e.preventDefault(); } }}
                />
              </div>
              {scheduled && (
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                  Scheduled delivery will be available in a future release.
                </span>
              )}
            </div>
          </div>
        )}

        <div className="export-card">
          <span style={{ fontWeight: 'var(--font-weight-semibold)', minWidth: 100 }}>Export formats</span>
          <button className="export-item" onClick={() => window.print()}>
            <Svg size={20}>{ICONS.file}</Svg>
            <div style={{ textAlign: 'left' }}><div className="ei-name">PDF</div><div className="ei-label">Printable report</div></div>
          </button>
          <button className="export-item" onClick={downloadCsv}>
            <Svg size={20}>{ICONS.download}</Svg>
            <div style={{ textAlign: 'left' }}><div className="ei-name">CSV</div><div className="ei-label">Raw data</div></div>
          </button>
          <button className="export-item" onClick={downloadCsv}>
            <Svg size={20}>{ICONS.sheet}</Svg>
            <div style={{ textAlign: 'left' }}><div className="ei-name">Excel</div><div className="ei-label">Spreadsheet (CSV)</div></div>
          </button>
          <button className="export-item" onClick={emailReport}>
            <Svg size={20}>{ICONS.mail}</Svg>
            <div style={{ textAlign: 'left' }}><div className="ei-name">Email</div><div className="ei-label">Share via email</div></div>
          </button>
        </div>

        <div>
          <div className="section-title">Saved Reports</div>
          <div className="empty-state" style={{ padding: 'var(--space-8) var(--space-6)' }}>
            <Svg size={48}>{ICONS.emptyDoc}</Svg>
            <h3>No reports generated yet</h3>
            <p>Generate your first report to track team and conversation performance.</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-reports">
      <main className="main">
        <header className="page-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-4)' }}>
            <h1>Reports</h1>
          </div>
          <div className="header-actions">
            <button className="btn btn-primary" onClick={() => setPreview('Conversation Summary')}>
              <Svg>{ICONS.plus}</Svg>Generate Report
            </button>
          </div>
        </header>
        {content}
      </main>
    </div>
  );
}
