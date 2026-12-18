/**
 * Reports — workspace analytics over the live conversation data.
 *
 * Aggregates via GET /api/reports/summary (server-side, all conversations):
 * volume, status split, per-channel split, 14-day activity bar chart.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import { useAuth } from '../../inbox/auth';
import { canReviewQa } from '../navigation';
import { CsatPage } from './CsatPage';
import { PageHeader } from '../ui';
import './pages.css';

export interface ReportsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function ReportsPage(_props: ReportsPageProps) {
  const toast = useToast();
  const { user } = useAuth();
  const isQaOnly = user?.role === 'qa_reviewer';
  const canSeeCsat = canReviewQa(user?.role, user?.permissions) || user?.csatVisibleToAgents === true;
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof api.reportsSummary>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [perfView, setPerfView] = useState<'agent' | 'team'>('agent');
  const [perfSort, setPerfSort] = useState<'name' | 'total' | 'open' | 'resolved' | 'resolution_rate'>('total');
  const [perfDir, setPerfDir] = useState<'asc' | 'desc'>('desc');

  const exportConversations = async () => {
    setExporting(true);
    try {
      const filename = await api.exportConversationsCsv({ archived: false });
      toast({ body: `Exported ${filename}` });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'CSV export failed', type: 'error' });
    } finally {
      setExporting(false);
    }
  };

  const load = useCallback(async () => {
    if (isQaOnly) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const s = await api.reportsSummary();
      setSummary(s);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load report data');
    } finally {
      setLoading(false);
    }
  }, [isQaOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = useMemo(() => {
    if (!summary) {
      return { days: [] as Array<{ label: string; iso: string; count: number }>, maxDay: 1, statusRows: [] as Array<[string, number]>, channelRows: [] as Array<[string, number]>, unassigned: 0, unread: 0, starred: 0, open: 0, resolved: 0, resolutionRate: 0, total: 0 };
    }
    return {
      days: summary.days,
      maxDay: Math.max(1, ...summary.days.map((d) => d.count)),
      statusRows: Object.entries(summary.statusCounts).sort((a, b) => b[1] - a[1]),
      channelRows: Object.entries(summary.channelCounts).sort((a, b) => b[1] - a[1]),
      unassigned: summary.unassigned,
      unread: summary.unread,
      starred: summary.starred,
      open: summary.open,
      resolved: summary.resolved,
      resolutionRate: summary.resolutionRate,
      total: summary.total,
    };
  }, [summary]);

  const perfRows = useMemo(() => {
    if (!summary) return [] as Array<{ id: string; name: string; total: number; open: number; resolved: number; resolution_rate: number }>;
    const rows = perfView === 'agent'
      ? (summary.byAgent ?? []).map((r) => ({ id: r.agent_id, name: r.agent_name, total: r.total, open: r.open, resolved: r.resolved, resolution_rate: r.resolution_rate }))
      : (summary.byTeam ?? []).map((r) => ({ id: r.team_id, name: r.team_name, total: r.total, open: r.open, resolved: r.resolved, resolution_rate: r.resolution_rate }));
    return [...rows].sort((a, b) => {
      const cmp = perfSort === 'name'
        ? a.name.localeCompare(b.name)
        : Number(a[perfSort] ?? 0) - Number(b[perfSort] ?? 0) || a.name.localeCompare(b.name);
      return perfDir === 'asc' ? cmp : -cmp;
    });
  }, [summary, perfView, perfSort, perfDir]);

  const togglePerfSort = (key: typeof perfSort) => {
    if (perfSort === key) {
      setPerfDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setPerfSort(key);
      setPerfDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  const perfColumns: Array<{ key: typeof perfSort; label: string }> = [
    { key: 'name', label: perfView === 'agent' ? 'Agent' : 'Team' },
    { key: 'total', label: 'Conversations' },
    { key: 'open', label: 'Open' },
    { key: 'resolved', label: 'Resolved' },
    { key: 'resolution_rate', label: 'Resolution rate' },
  ];

  if (isQaOnly) {
    return (
      <div className="ccx-reports ccx-page" data-testid="reports-qa-csat">
        <PageHeader
          title="Reports & CSAT"
          description="Customer satisfaction survey results. Available to QA reviewers and admins."
          testId="ccx-reports-page-header"
        />
        <div className="ccx-reports__csat" data-testid="reports-csat">
          <CsatPage embedded />
        </div>
      </div>
    );
  }

  return (
    <div className="ccx-reports ccx-page">
      <PageHeader
        title="Reports"
        description="Volume, response times and CSAT."
        testId="ccx-reports-page-header"
        actions={
          <Button
            label={exporting ? 'Exporting…' : 'Export CSV'}
            variant="ghost"
            size="sm"
            isDisabled={exporting}
            onClick={() => void exportConversations()}
            data-testid="reports-export-conversations"
          />
        }
      />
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
                  <span style={{ width: `${Math.round((count / (stats.total || 1)) * 100)}%` }} />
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
                  <span style={{ width: `${Math.round((count / (stats.total || 1)) * 100)}%` }} />
                </span>
                <span className="ccx-reports__split-count">{count}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="ccx-services__card ccx-reports__perf" data-testid="reports-performance">
          <div className="ccx-reports__perf-head">
            <h4 className="ccx-services__card-title">Performance by {perfView}</h4>
            <div className="ccx-reports__perf-toggle" role="group" aria-label="Group performance by">
              <button
                type="button"
                className={`ccx-reports__perf-tab${perfView === 'agent' ? ' is-active' : ''}`}
                aria-pressed={perfView === 'agent'}
                onClick={() => setPerfView('agent')}
                data-testid="reports-perf-view-agent"
              >By agent</button>
              <button
                type="button"
                className={`ccx-reports__perf-tab${perfView === 'team' ? ' is-active' : ''}`}
                aria-pressed={perfView === 'team'}
                onClick={() => setPerfView('team')}
                data-testid="reports-perf-view-team"
              >By team</button>
            </div>
          </div>
          {perfRows.length === 0 ? (
            <div className="ccx-phone-empty" data-testid="reports-performance-empty">No conversation activity to group yet.</div>
          ) : (
            <div className="ccx-reports__perf-scroll">
              <table className="ccx-reports__perf-table" data-testid="reports-performance-table">
                <thead>
                  <tr>
                    {perfColumns.map((col) => (
                      <th key={col.key} aria-sort={perfSort === col.key ? (perfDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                        <button
                          type="button"
                          className={`ccx-reports__perf-sort${perfSort === col.key ? ' is-active' : ''}`}
                          onClick={() => togglePerfSort(col.key)}
                          data-testid={`reports-perf-sort-${col.key}`}
                        >
                          {col.label}{perfSort === col.key ? (perfDir === 'asc' ? ' ↑' : ' ↓') : ''}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {perfRows.map((row) => (
                    <tr key={row.id} data-testid={`reports-perf-row-${row.id}`}>
                      <td>{row.name}</td>
                      <td>{row.total}</td>
                      <td>{row.open}</td>
                      <td>{row.resolved}</td>
                      <td>{row.resolution_rate}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </>
    )}
    {canSeeCsat && (
      <div className="ccx-reports__csat" data-testid="reports-csat">
        <CsatPage embedded />
      </div>
    )}
  </div>
  );
}
