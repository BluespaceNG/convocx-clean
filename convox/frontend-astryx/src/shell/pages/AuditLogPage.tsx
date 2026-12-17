/**
 * Audit Log — admin viewer over the workspace audit trail.
 *
 * Every successful mutating API request (creates, updates, deletes, sends,
 * settings changes, etc.) is recorded by the backend audit middleware with
 * actor identity, role, action, entity, request metadata, IP and user agent.
 * This page exposes search + action filtering and expandable metadata.
 */
import { Fragment, useCallback, useEffect, useState } from 'react';
import { Button, useToast } from '@astryxdesign/core';
import { api, type AuditLogRow } from '../../inbox/api';
import { PageHeader, EmptyBlock } from '../ui';
import './pages.css';

export interface AuditLogPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

const PAGE_SIZE = 100;

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

export function AuditLogPage(_props: AuditLogPageProps) {
  const toast = useToast();
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [actions, setActions] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const load = useCallback(async (nextOffset = offset, nextSearch = search, nextAction = action) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.auditLogs({
        search: nextSearch.trim() || undefined,
        action: nextAction || undefined,
        limit: PAGE_SIZE,
        offset: nextOffset,
      });
      setLogs(res.logs ?? []);
      setActions(res.actions ?? []);
      setTotal(res.total ?? 0);
      setOffset(nextOffset);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load audit logs');
    } finally {
      setLoading(false);
    }
  }, [offset, search, action]);

  useEffect(() => {
    void load(0, '', '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyFilters = () => {
    void load(0, search, action);
  };

  const resetFilters = () => {
    setSearch('');
    setAction('');
    void load(0, '', '');
  };

  const copyMetadata = async (row: AuditLogRow) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(row.metadata ?? {}, null, 2));
      toast({ body: 'Metadata copied' });
    } catch {
      toast({ body: 'Clipboard unavailable', type: 'error' });
    }
  };

  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(total, offset + logs.length);

  return (
    <div className="ccx-audit ccx-page">
      <PageHeader
        title="Audit Log"
        description="Workspace security trail — who changed what, when, and from where."
        testId="ccx-audit-page-header"
        actions={
          <Button
            label={loading ? 'Refreshing…' : 'Refresh'}
            variant="ghost"
            size="sm"
            isDisabled={loading}
            onClick={() => void load(offset, search, action)}
            data-testid="audit-refresh"
          />
        }
      />

      <div className="ccx-ui-toolbar" data-testid="audit-filters">
        <div className="ccx-channels__search">
          <input
            type="search"
            placeholder="Search action, actor, entity or summary"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') applyFilters(); }}
            aria-label="Search audit logs"
            data-testid="audit-search"
          />
        </div>
        <select
          className="ccx-ui-select"
          value={action}
          onChange={(e) => setAction(e.target.value)}
          aria-label="Filter by action"
          data-testid="audit-action-filter"
        >
          <option value="">All actions</option>
          {actions.map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
        <Button label="Apply" variant="primary" size="sm" onClick={applyFilters} data-testid="audit-apply" />
        <Button label="Reset" variant="ghost" size="sm" onClick={resetFilters} data-testid="audit-reset" />
        <span className="ccx-audit__count" data-testid="audit-total">{total} events</span>
      </div>

      {error ? (
        <div className="ccx-channels__state ccx-channels__state--error" data-testid="audit-error">
          {error}
          <Button label="Retry" variant="ghost" onClick={() => void load(offset, search, action)} />
        </div>
      ) : loading ? (
        <div className="ccx-channels__state" data-testid="audit-loading">Loading audit trail…</div>
      ) : logs.length === 0 ? (
        <EmptyBlock testId="audit-empty">
          No audit events match these filters yet. Admin actions appear here as they happen.
        </EmptyBlock>
      ) : (
        <div className="ccx-table-scroll ccx-ui-card ccx-audit__table-wrap">
          <table className="ccx-webhooks__table ccx-audit__table" data-testid="audit-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Entity</th>
                <th>Summary</th>
                <th>IP</th>
                <th aria-label="Details" />
              </tr>
            </thead>
            <tbody>
              {logs.map((row) => {
                const open = expandedId === row.id;
                return (
                  <Fragment key={row.id}>
                    <tr data-testid={`audit-row-${row.id}`}>
                      <td title={row.created_at}>{formatWhen(row.created_at)}</td>
                      <td>
                        <div className="ccx-audit__actor">{row.actor_email || 'System'}</div>
                        {row.actor_role && <div className="ccx-audit__sub">{row.actor_role}{row.impersonated_by ? ' · impersonated' : ''}</div>}
                      </td>
                      <td><code className="ccx-audit__action">{row.action}</code></td>
                      <td>
                        {row.entity_type || '—'}
                        {row.entity_id && <div className="ccx-audit__sub ccx-audit__id">{row.entity_id}</div>}
                      </td>
                      <td>{row.summary || '—'}</td>
                      <td>{row.ip_address || '—'}</td>
                      <td>
                        <Button
                          label={open ? 'Hide' : 'Details'}
                          variant="ghost"
                          size="sm"
                          onClick={() => setExpandedId(open ? null : row.id)}
                          data-testid={`audit-details-${row.id}`}
                        />
                      </td>
                    </tr>
                    {open && (
                      <tr key={`${row.id}-meta`} className="ccx-audit__detail-row">
                        <td colSpan={7}>
                          <div className="ccx-audit__meta" data-testid={`audit-metadata-${row.id}`}>
                            <div className="ccx-audit__meta-head">
                              <strong>Request metadata</strong>
                              <Button label="Copy JSON" variant="ghost" size="sm" onClick={() => void copyMetadata(row)} />
                            </div>
                            <pre>{JSON.stringify(row.metadata ?? {}, null, 2)}</pre>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {total > PAGE_SIZE && (
        <div className="ccx-pager" data-testid="audit-pager">
          <span>{from}–{to} of {total}</span>
          <Button
            label="Previous"
            variant="ghost"
            size="sm"
            isDisabled={offset <= 0 || loading}
            onClick={() => void load(Math.max(0, offset - PAGE_SIZE), search, action)}
            data-testid="audit-prev"
          />
          <Button
            label="Next"
            variant="ghost"
            size="sm"
            isDisabled={offset + PAGE_SIZE >= total || loading}
            onClick={() => void load(offset + PAGE_SIZE, search, action)}
            data-testid="audit-next"
          />
        </div>
      )}
    </div>
  );
}
