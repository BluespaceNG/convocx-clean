import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import * as adminApi from '../api/admin';
import type { AdminAccount, AdminAccountDetail, AdminAccountStats } from '../api/types';

function SkeletonRow({ cols }: { cols: number }) {
  return (
    <tr>
      {Array.from({ length: cols }).map((_, i) => (
        <td key={i} style={{ padding: 'var(--space-3) var(--space-4)' }}>
          <div style={{
            height: 16, borderRadius: 'var(--radius-sm)',
            background: 'var(--bg-surface-sunken)',
            width: i === 0 ? '60%' : i === 1 ? '40%' : '70%',
            animation: 'shimmer 1.5s infinite',
          }} />
        </td>
      ))}
    </tr>
  );
}

function StatCard({ label, value, icon, color }: { label: string; value: string; icon: JSX.Element; color: string }) {
  return (
    <div style={{
      background: 'var(--bg-surface)',
      border: '1px solid var(--border-default)',
      borderRadius: 'var(--radius-xl)',
      padding: 'var(--space-4)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', marginBottom: 'var(--space-3)' }}>
        <div style={{
          width: 40, height: 40, borderRadius: 'var(--radius-lg)',
          background: `${color}15`, color, display: 'flex',
          alignItems: 'center', justifyContent: 'center',
        }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            {icon}
          </svg>
        </div>
        <div>
          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{label}</div>
          <div style={{ fontSize: 'var(--text-xl)', fontWeight: 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>{value}</div>
        </div>
      </div>
    </div>
  );
}

function Badge({ variant, children }: { variant: string; children: React.ReactNode }) {
  const colors: Record<string, { bg: string; color: string; border: string }> = {
    active: { bg: 'var(--status-success-bg)', color: 'var(--status-success-fg)', border: 'color-mix(in srgb, var(--status-success-fg) 20%, transparent)' },
    trial: { bg: 'var(--status-warning-bg)', color: 'var(--status-warning-fg)', border: 'color-mix(in srgb, var(--status-warning-fg) 20%, transparent)' },
    suspended: { bg: 'var(--status-danger-bg)', color: 'var(--status-danger-fg)', border: 'color-mix(in srgb, var(--status-danger-fg) 20%, transparent)' },
    cancelled: { bg: 'var(--bg-surface-sunken)', color: 'var(--text-muted)', border: 'var(--border-default)' },
    deleted: { bg: 'var(--bg-surface-sunken)', color: 'var(--text-muted)', border: 'var(--border-default)' },
    primary: { bg: 'var(--interactive-primary-subtle)', color: 'var(--interactive-primary)', border: 'color-mix(in srgb, var(--interactive-primary) 20%, transparent)' },
    secondary: { bg: 'var(--bg-surface-sunken)', color: 'var(--text-secondary)', border: 'var(--border-default)' },
    outline: { bg: 'transparent', color: 'var(--text-secondary)', border: 'var(--border-default)' },
  };
  const c = colors[variant] || colors.secondary;
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 'var(--space-1)',
      padding: 'var(--space-1) var(--space-2)', borderRadius: 'var(--radius-pill)',
      fontSize: 'var(--text-xs)', fontWeight: 'var(--font-weight-medium)',
      background: c.bg, color: c.color, border: `1px solid ${c.border}`,
      textTransform: 'capitalize',
    }}>{children}</span>
  );
}

function Dialog({ open, onClose, title, children, maxWidth = '500px' }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; maxWidth?: string }) {
  if (!open) return null;
  return (
    <>
      <div onClick={onClose} style={{
        position: 'fixed', inset: 0, background: 'var(--bg-overlay)',
        zIndex: 900,
      }} />
      <div role="dialog" aria-modal="true" aria-label={title} style={{
        position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
        zIndex: 1000, maxWidth, width: '90vw', maxHeight: '85vh', overflowY: 'auto',
        background: 'var(--bg-surface-raised)', border: '1px solid var(--border-default)',
        borderRadius: 'var(--radius-2xl)', boxShadow: 'var(--shadow-xl)',
      }}>
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          padding: 'var(--space-5) var(--space-6)', borderBottom: '1px solid var(--border-subtle)',
        }}>
          <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--font-weight-semibold)' }}>{title}</h2>
          <button onClick={onClose} style={{
            background: 'none', border: 'none', cursor: 'pointer',
            color: 'var(--text-muted)', padding: 'var(--space-1)',
            minWidth: 32, minHeight: 32, display: 'flex', alignItems: 'center', justifyContent: 'center',
          }} aria-label="Close dialog">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
        <div style={{ padding: 'var(--space-6)' }}>
          {children}
        </div>
      </div>
    </>
  );
}

function ConfirmDialog({ open, onClose, title, message, confirmLabel, onConfirm, variant = 'danger' }: {
  open: boolean; onClose: () => void; title: string; message: string;
  confirmLabel: string; onConfirm: () => void; variant?: 'danger' | 'warning';
}) {
  if (!open) return null;
  return (
    <>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'var(--bg-overlay)', zIndex: 900 }} />
      <div role="alertdialog" aria-modal="true" aria-label={title} style={{
        position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
        zIndex: 1000, maxWidth: '420px', width: '90vw',
        background: 'var(--bg-surface-raised)', border: '1px solid var(--border-default)',
        borderRadius: 'var(--radius-2xl)', boxShadow: 'var(--shadow-xl)',
      }}>
        <div style={{ padding: 'var(--space-6)' }}>
          <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--font-weight-semibold)', margin: '0 0 var(--space-2)' }}>{title}</h2>
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', margin: '0 0 var(--space-6)' }}>{message}</p>
          <div style={{ display: 'flex', gap: 'var(--space-3)', justifyContent: 'flex-end' }}>
            <button onClick={onClose} style={{
              padding: 'var(--space-2) var(--space-4)', borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-default)', background: 'transparent',
              color: 'var(--text-secondary)', fontSize: 'var(--text-sm)',
              fontWeight: 'var(--font-weight-medium)', cursor: 'pointer',
              fontFamily: 'inherit', minHeight: 'var(--control-height-md)',
            }}>Cancel</button>
            <button onClick={() => { onConfirm(); onClose(); }} style={{
              padding: 'var(--space-2) var(--space-4)', borderRadius: 'var(--radius-md)',
              border: 'none', cursor: 'pointer', fontSize: 'var(--text-sm)',
              fontWeight: 'var(--font-weight-semibold)', fontFamily: 'inherit',
              minHeight: 'var(--control-height-md)',
              background: variant === 'danger' ? 'var(--status-danger-fg)' : 'var(--status-warning-fg)',
              color: 'var(--color-neutral-0)',
            }}>{confirmLabel}</button>
          </div>
        </div>
      </div>
    </>
  );
}

function statusBadgeVariant(status: string): string {
  switch (status) {
    case 'active': return 'active';
    case 'trial': return 'trial';
    case 'suspended': return 'suspended';
    default: return 'deleted';
  }
}

export function AdminDashboard() {
  const { token, logout } = useAuth();
  const { addToast } = useToast();
  const [accounts, setAccounts] = useState<AdminAccount[]>([]);
  const [stats, setStats] = useState<AdminAccountStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [planFilter, setPlanFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedAccount, setSelectedAccount] = useState<AdminAccountDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [suspendTarget, setSuspendTarget] = useState<AdminAccount | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminAccount | null>(null);

  const fetchData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const [accts, sts] = await Promise.all([
        adminApi.getAccounts({
          status: statusFilter !== 'all' ? statusFilter : undefined,
          plan: planFilter !== 'all' ? planFilter : undefined,
          search: search || undefined,
        }, token),
        adminApi.getAccountStats(token),
      ]);
      setAccounts(accts.data);
      setStats(sts);
    } catch (err: any) {
      if (err.status === 401 || err.status === 403) {
        logout();
        return;
      }
      setError(err.message || 'Failed to load accounts');
    } finally {
      setLoading(false);
    }
  }, [token, statusFilter, planFilter, search, logout]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const openDetail = useCallback(async (id: string) => {
    if (!token) return;
    setDetailLoading(true);
    try {
      const detail = await adminApi.getAccount(id, token);
      setSelectedAccount(detail);
    } catch (err: any) {
      addToast(err.message || 'Failed to load account details', 'error');
    } finally {
      setDetailLoading(false);
    }
  }, [token, addToast]);

  const handleSuspend = useCallback(async () => {
    if (!suspendTarget || !token) return;
    try {
      const result = await adminApi.suspendAccount(suspendTarget.id, token);
      addToast(`Account "${result.name}" has been suspended.`, 'success');
      setSuspendTarget(null);
      fetchData();
    } catch (err: any) {
      addToast(err.message || 'Failed to suspend account', 'error');
    }
  }, [suspendTarget, token, addToast, fetchData]);

  const handleDelete = useCallback(async () => {
    if (!deleteTarget || !token) return;
    try {
      const result = await adminApi.deleteAccount(deleteTarget.id, token);
      addToast(`Account "${result.name}" has been deleted.`, 'success');
      setDeleteTarget(null);
      fetchData();
    } catch (err: any) {
      addToast(err.message || 'Failed to delete account', 'error');
    }
  }, [deleteTarget, token, addToast, fetchData]);

  const isSkeleton = loading && accounts.length === 0;

  return (
    <div>
      <div style={{ marginBottom: 'var(--space-8)' }}>
        <h1 style={{ fontSize: 'var(--text-2xl)', fontWeight: 'var(--font-weight-bold)', margin: '0 0 var(--space-1)' }}>Accounts</h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)', margin: 0 }}>Manage all tenant accounts</p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 'var(--space-4)', marginBottom: 'var(--space-8)' }}>
        <StatCard label="Total Accounts" value={stats ? String(stats.total) : '—'} color="var(--color-primary-500)" icon={<><rect x="2" y="2" width="20" height="20" rx="4"/><path d="M8 2v4M16 2v4M3 10h18M10 14h4"/></>} />
        <StatCard label="Active" value={stats ? String(stats.active) : '—'} color="var(--color-success-500)" icon={<><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></>} />
        <StatCard label="Trial" value={stats ? String(stats.trial) : '—'} color="var(--color-warning-500)" icon={<><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></>} />
        <StatCard label="Suspended" value={stats ? String(stats.suspended) : '—'} color="var(--color-danger-500)" icon={<><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></>} />
      </div>

      {error && (
        <div style={{
          padding: 'var(--space-4)', marginBottom: 'var(--space-6)',
          background: 'var(--status-danger-bg)', color: 'var(--status-danger-fg)',
          borderRadius: 'var(--radius-lg)', fontSize: 'var(--text-sm)',
          display: 'flex', alignItems: 'center', gap: 'var(--space-2)',
        }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
          {error}
          <button onClick={fetchData} style={{
            marginLeft: 'auto', background: 'none', border: 'none',
            color: 'var(--interactive-primary)', cursor: 'pointer',
            fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-medium)',
            fontFamily: 'inherit',
          }}>Retry</button>
        </div>
      )}

      <div style={{
        background: 'var(--bg-surface)', border: '1px solid var(--border-default)',
        borderRadius: 'var(--radius-xl)', overflow: 'hidden',
      }}>
        <div style={{
          display: 'flex', gap: 'var(--space-3)', padding: 'var(--space-4)',
          borderBottom: '1px solid var(--border-subtle)', flexWrap: 'wrap',
        }}>
          <div style={{ position: 'relative', flex: 1, minWidth: 200 }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }}>
              <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
            </svg>
            <input
              type="text"
              placeholder="Search accounts..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              style={{
                width: '100%', paddingLeft: 36, paddingRight: 'var(--space-3)',
                height: 'var(--control-height-md)', borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-default)', background: 'var(--bg-surface-sunken)',
                fontSize: 'var(--text-sm)', color: 'var(--text-primary)', outline: 'none',
                fontFamily: 'inherit', boxSizing: 'border-box',
              }}
            />
          </div>
          <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} aria-label="Filter by status" style={{
            height: 'var(--control-height-md)', borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-default)', background: 'var(--bg-surface-sunken)',
            fontSize: 'var(--text-sm)', color: 'var(--text-primary)', padding: '0 var(--space-3)',
            fontFamily: 'inherit', minWidth: 140, cursor: 'pointer', outline: 'none',
          }}>
            <option value="all">All Status</option>
            <option value="active">Active</option>
            <option value="trial">Trial</option>
            <option value="suspended">Suspended</option>
          </select>
          <select value={planFilter} onChange={e => setPlanFilter(e.target.value)} aria-label="Filter by plan" style={{
            height: 'var(--control-height-md)', borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-default)', background: 'var(--bg-surface-sunken)',
            fontSize: 'var(--text-sm)', color: 'var(--text-primary)', padding: '0 var(--space-3)',
            fontFamily: 'inherit', minWidth: 140, cursor: 'pointer', outline: 'none',
          }}>
            <option value="all">All Plans</option>
            <option value="starter">Starter</option>
            <option value="growth">Growth</option>
            <option value="business">Business</option>
          </select>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border-default)' }}>
                {['Account', 'Slug', 'Plan', 'Status', 'Owner', 'Members', 'Billing', 'Created', 'Actions'].map(h => (
                  <th key={h} style={{
                    padding: 'var(--space-3) var(--space-4)', textAlign: 'left',
                    fontSize: 'var(--text-xs)', fontWeight: 'var(--font-weight-medium)',
                    color: 'var(--text-muted)', whiteSpace: 'nowrap',
                  }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {isSkeleton ? (
                Array.from({ length: 5 }).map((_, i) => <SkeletonRow key={i} cols={9} />)
              ) : accounts.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ padding: 'var(--space-10)', textAlign: 'center', color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
                    {error ? 'Failed to load accounts' : 'No accounts found'}
                  </td>
                </tr>
              ) : (
                accounts.map(acc => (
                  <tr key={acc.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: 'var(--space-3) var(--space-4)', fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-medium)' }}>{acc.name}</td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)', fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{acc.id.slice(0, 8)}</td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)' }}><Badge variant="secondary">{acc.plan}</Badge></td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)' }}>
                      <Badge variant={statusBadgeVariant(acc.status)}>
                        <span style={{ width: 6, height: 6, borderRadius: '50%', display: 'inline-block',
                          background: acc.status === 'active' ? 'var(--status-success-fg)' : acc.status === 'trial' ? 'var(--status-warning-fg)' : acc.status === 'suspended' ? 'var(--status-danger-fg)' : 'var(--text-muted)',
                        }} />
                        {acc.status}
                      </Badge>
                    </td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)', fontSize: 'var(--text-sm)', whiteSpace: 'nowrap' }}>{acc.owner}</td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)', fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>{acc.members}</td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)', fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-medium)' }}>
                      {!acc.isPaying ? 'Free' : `${acc.plan === 'business' ? '₦19,500' : '₦7,900'}/mo`}
                    </td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)', fontSize: 'var(--text-xs)', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{new Date(acc.created).toLocaleDateString()}</td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)' }}>
                      <div style={{ display: 'flex', gap: 'var(--space-1)' }}>
                        <button onClick={() => openDetail(acc.id)} style={{
                          background: 'none', border: '1px solid var(--border-default)',
                          borderRadius: 'var(--radius-md)', padding: 'var(--space-1) var(--space-2)',
                          cursor: 'pointer', color: 'var(--text-secondary)', fontSize: 'var(--text-xs)',
                          fontFamily: 'inherit', minWidth: 28, minHeight: 28, display: 'flex', alignItems: 'center', gap: 'var(--space-1)',
                        }} title="View Details" aria-label="View Details">
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                        </button>
                        {acc.status !== 'suspended' && (
                          <button onClick={() => setSuspendTarget(acc)} style={{
                            background: 'none', border: '1px solid var(--border-default)',
                            borderRadius: 'var(--radius-md)', padding: 'var(--space-1) var(--space-2)',
                            cursor: 'pointer', color: 'var(--status-warning-fg)', fontSize: 'var(--text-xs)',
                            fontFamily: 'inherit', minWidth: 28, minHeight: 28, display: 'flex', alignItems: 'center',
                          }} title="Suspend" aria-label="Suspend">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
                          </button>
                        )}
                        <button onClick={() => setDeleteTarget(acc)} style={{
                          background: 'none', border: '1px solid var(--border-default)',
                          borderRadius: 'var(--radius-md)', padding: 'var(--space-1) var(--space-2)',
                          cursor: 'pointer', color: 'var(--status-danger-fg)', fontSize: 'var(--text-xs)',
                          fontFamily: 'inherit', minWidth: 28, minHeight: 28, display: 'flex', alignItems: 'center',
                        }} title="Delete" aria-label="Delete">
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Dialog open={!!selectedAccount || detailLoading} onClose={() => setSelectedAccount(null)} title="Account Details" maxWidth="600px">
        {detailLoading ? (
          <div style={{ padding: 'var(--space-10)', textAlign: 'center', color: 'var(--text-muted)' }}>Loading...</div>
        ) : selectedAccount ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-6)' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-4)' }}>
              {[
                { label: 'Name', value: selectedAccount.name },
                { label: 'Plan', value: selectedAccount.plan },
                { label: 'Owner', value: selectedAccount.owner },
                { label: 'Members', value: String(selectedAccount.members) },
                { label: 'Conversations', value: String(selectedAccount.conversations) },
                { label: 'Created', value: new Date(selectedAccount.created).toLocaleDateString() },
                { label: 'Status', value: selectedAccount.status },
                { label: 'Billing', value: selectedAccount.isPaying ? `${selectedAccount.plan === 'business' ? '₦19,500' : '₦7,900'}/mo` : 'Free' },
              ].map(({ label, value }) => (
                <div key={label}>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginBottom: 'var(--space-1)' }}>{label}</div>
                  <div style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-medium)', textTransform: 'capitalize' }}>{value}</div>
                </div>
              ))}
            </div>
            <div>
              <h3 style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-semibold)', margin: '0 0 var(--space-3)' }}>Team Members</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                {selectedAccount.teamMembers.map((m) => (
                  <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-2) var(--space-3)', borderRadius: 'var(--radius-md)', background: 'var(--bg-surface-sunken)' }}>
                    <div style={{
                      width: 32, height: 32, borderRadius: '50%',
                      background: 'var(--avatar-default-bg)', color: 'var(--avatar-default-fg)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: 'var(--text-xs)', fontWeight: 'var(--font-weight-bold)',
                    }}>{m.displayName.split(' ').map(n => n[0]).join('')}</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-medium)' }}>{m.displayName}</div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{m.email}</div>
                    </div>
                    <Badge variant={m.role === 'admin' ? 'primary' : 'secondary'}>{m.role}</Badge>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <button style={{
                width: '100%', padding: 'var(--space-3) var(--space-6)',
                background: 'var(--interactive-primary)', color: 'var(--text-on-primary)',
                borderRadius: 'var(--radius-md)', border: 'none', cursor: 'pointer',
                fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-semibold)',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 'var(--space-2)',
                fontFamily: 'inherit',
              }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 00-3-3.87"/></svg>
                Impersonate This Account
              </button>
            </div>
          </div>
        ) : (
          <div style={{ padding: 'var(--space-6)', textAlign: 'center', color: 'var(--status-danger-fg)' }}>Failed to load account details</div>
        )}
      </Dialog>

      <ConfirmDialog
        open={!!suspendTarget}
        onClose={() => setSuspendTarget(null)}
        title="Suspend Account"
        message={`Are you sure you want to suspend "${suspendTarget?.name}"? Users will lose access until the account is reactivated.`}
        confirmLabel="Suspend Account"
        onConfirm={handleSuspend}
        variant="warning"
      />

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title="Delete Account"
        message={`This will permanently delete "${deleteTarget?.name}" and all associated data (${deleteTarget?.members} members, ${deleteTarget?.conversations} conversations). This action cannot be undone.`}
        confirmLabel="Delete Permanently"
        onConfirm={handleDelete}
        variant="danger"
      />
    </div>
  );
}
