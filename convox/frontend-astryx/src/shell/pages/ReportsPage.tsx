/**
 * Reports — workspace analytics over the live conversation data.
 *
 * Aggregates /api/conversations (full fetch) client-side: volume, status
 * split, per-channel split, 14-day activity bar chart (pure CSS bars,
 * tokenised). The metrics endpoint is Prometheus-format (ops), so the
 * workspace dashboard owns its aggregation until a dedicated reporting
 * endpoint lands.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import type { Conversation } from '../../inbox/types';
import { CsatPage } from './CsatPage';
import './pages.css';

export interface ReportsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function ReportsPage(_props: ReportsPageProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Pull up to 3 pages for the workspace aggregates.
      const pages = await Promise.all([0, 50, 100].map((offset) => api.listConversations({ offset })));
      setConversations(pages.flatMap((p) => p.data));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load report data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = useMemo(() => {
    const now = new Date();
    const days: { label: string; iso: string; count: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now.getTime() - i * DAY_MS);
      days.push({ label: d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), iso: d.toISOString().slice(0, 10), count: 0 });
    }
    const byDay = new Map(days.map((d) => [d.iso, d]));

    const statusCounts: Record<string, number> = {};
    const channelCounts: Record<string, number> = {};
    let unassigned = 0;
    let unread = 0;
    let starred = 0;

    for (const c of conversations) {
      statusCounts[c.status] = (statusCounts[c.status] ?? 0) + 1;
      const ch = c.channel_platform ?? c.channel_name ?? 'unknown';
      channelCounts[ch] = (channelCounts[ch] ?? 0) + 1;
      if (!c.assigned_to) unassigned += 1;
      if ((c.unread_count ?? 0) > 0) unread += 1;
      if (c.is_starred) starred += 1;
      const dayKey = (c.updated_at || c.created_at || '').slice(0, 10);
      const day = byDay.get(dayKey);
      if (day) day.count += 1;
    }

    const maxDay = Math.max(1, ...days.map((d) => d.count));
    const statusRows = Object.entries(statusCounts).sort((a, b) => b[1] - a[1]);
    const channelRows = Object.entries(channelCounts).sort((a, b) => b[1] - a[1]);
    const open = statusCounts['open'] ?? 0;
    const resolved = statusCounts['resolved'] ?? 0;
    const resolutionRate = conversations.length ? Math.round((resolved / conversations.length) * 100) : 0;

    return { days, maxDay, statusRows, channelRows, unassigned, unread, starred, open, resolved, resolutionRate, total: conversations.length };
  }, [conversations]);

  return (
    <div className="ccx-reports ccx-page">
      <div className="ccx-page__header" data-testid="ccx-reports-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Reports</h1>
          <p className="ccx-page__desc">Volume, response times and CSAT.</p>
        </div>
      </div>
    {loading ? (
      <div className="ccx-channels__state" data-testid="reports-loading">Loading report data…</div>
    ) : error ? (
      <div className="ccx-channels__state ccx-channels__state--error" data-testid="reports-error">
        {error}
        <Button label="Retry" variant="ghost" onClick={() => void load()} />
      </div>
    ) : (
      <>
        <div className="ccx-reports__cards" data-testid="reports-cards">
          <div className="ccx-services__card ccx-reports__card">
            <div className="ccx-reports__card-num">{stats.total}</div>
            <div className="ccx-reports__card-label">Conversations</div>
          </div>
          <div className="ccx-services__card ccx-reports__card">
            <div className="ccx-reports__card-num">{stats.open}</div>
            <div className="ccx-reports__card-label">Open</div>
          </div>
          <div className="ccx-services__card ccx-reports__card">
            <div className="ccx-reports__card-num">{stats.resolved}</div>
            <div className="ccx-reports__card-label">Resolved</div>
          </div>
          <div className="ccx-services__card ccx-reports__card">
            <div className="ccx-reports__card-num">{stats.resolutionRate}%</div>
            <div className="ccx-reports__card-label">Resolution rate</div>
          </div>
          <div className="ccx-services__card ccx-reports__card">
            <div className="ccx-reports__card-num">{stats.unassigned}</div>
            <div className="ccx-reports__card-label">Unassigned</div>
          </div>
        </div>

        <div className="ccx-services__card ccx-reports__chart-card" data-testid="reports-volume">
          <h4 className="ccx-services__card-title">Conversations — last 14 days</h4>
          <div className="ccx-reports__chart">
            {stats.days.map((d) => (
              <div className="ccx-reports__bar-col" key={d.iso} title={`${d.label}: ${d.count}`}>
                <div
                  className="ccx-reports__bar"
                  style={{ height: `${Math.max(4, Math.round((d.count / stats.maxDay) * 100))}%` }}
                />
                <span className="ccx-reports__bar-label">{d.label.split(' ')[0]}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="ccx-reports__splits" data-testid="reports-splits">
          <div className="ccx-services__card">
            <h4 className="ccx-services__card-title">By status</h4>
            {stats.statusRows.map(([status, count]) => (
              <div className="ccx-reports__split-row" key={status}>
                <span className="ccx-reports__split-name">{status}</span>
                <span className="ccx-reports__split-bar">
                  <span style={{ width: `${Math.round((count / stats.total) * 100)}%` }} />
                </span>
                <span className="ccx-reports__split-count">{count}</span>
              </div>
            ))}
          </div>
          <div className="ccx-services__card">
            <h4 className="ccx-services__card-title">By channel</h4>
            {stats.channelRows.map(([channel, count]) => (
              <div className="ccx-reports__split-row" key={channel}>
                <span className="ccx-reports__split-name">{channel}</span>
                <span className="ccx-reports__split-bar">
                  <span style={{ width: `${Math.round((count / stats.total) * 100)}%` }} />
                </span>
                <span className="ccx-reports__split-count">{count}</span>
              </div>
            ))}
          </div>
        </div>
      </>
    )}
    <div className="ccx-reports__csat" data-testid="reports-csat">
      <CsatPage />
    </div>
  </div>
  );
}
