import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import * as adminApi from '../api/admin';
import type { AdminUser, AdminUserStats } from '../api/types';

function SkeletonRow({ cols }: { cols: number }) {
  return (
    <tr>
      {Array.from({ length: cols }).map((_, i) => (
        <td key={i} style={{ padding: 'var(--space-3) var(--space-4)' }}>
          <div style={{
            height: 16, borderRadius: 'var(--radius-sm)',
            background: 'var(--bg-surface-sunken)',
            width: i === 0 ? '60%' : i === 1 ? '40%' : '50%',
            animation: 'shimmer 1.5s infinite',
          }} />
        </td>
      ))}
    </tr>
  );
}

function StatCard({ label, value, color, icon }: { label: string; value: string; color: string; icon: JSX.Element }) {
  return (
    <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-default)', borderRadius: 'var(--radius-xl)', padding: 'var(--space-4)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', marginBottom: 'var(--space-3)' }}>
        <div style={{ width: 40, height: 40, borderRadius: 'var(--radius-lg)', background: `${color}15`, color, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
        </div>
        <div>
          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{label}</div>
          <div style={{ fontSize: 'var(--text-xl)', fontWeight: 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>{value}</div>
        </div>
      </div>
    </div>
  );
}

function roleBadgeStyle(role: string): React.CSSProperties {
  if (role === 'admin') return { background: 'var(--interactive-primary-subtle)', color: 'var(--interactive-primary)', border: '1px solid color-mix(in srgb, var(--interactive-primary) 20%, transparent)' };
  return { background: 'transparent', color: 'var(--text-secondary)', border: '1px solid var(--border-default)' };
}

export function AdminUsers() {
  const { token, logout } = useAuth();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [stats, setStats] = useState<AdminUserStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');

  const fetchData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const [usr, sts] = await Promise.all([
        adminApi.getUsers({ role: roleFilter !== 'all' ? roleFilter : undefined, search: search || undefined }, token),
        adminApi.getUserStats(token),
      ]);
      setUsers(usr.data);
      setStats(sts);
    } catch (err: any) {
      if (err.status === 401 || err.status === 403) { logout(); return; }
      setError(err.message || 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }, [token, roleFilter, search, logout]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const isSkeleton = loading && users.length === 0;

  return (
    <div>
      <div style={{ marginBottom: 'var(--space-8)' }}>
        <h1 style={{ fontSize: 'var(--text-2xl)', fontWeight: 'var(--font-weight-bold)', margin: '0 0 var(--space-1)' }}>Users</h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)', margin: 0 }}>Manage users across all accounts</p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 'var(--space-4)', marginBottom: 'var(--space-8)' }}>
        <StatCard label="Total Users" value={stats ? String(stats.total) : '—'} color="var(--color-primary-500)" icon={<><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87"/><path d="M16 3.13a4 4 0 010 7.75"/></>} />
        <StatCard label="Online" value={stats ? '—' : '—'} color="var(--color-success-500)" icon={<><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></>} />
        <StatCard label="Admins" value={stats ? String(stats.admins) : '—'} color="var(--color-warning-500)" icon={<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>} />
        <StatCard label="Agents" value={stats ? String(stats.agents) : '—'} color="var(--color-accent-400)" icon={<><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/></>} />
      </div>

      {error && (
        <div style={{ padding: 'var(--space-4)', marginBottom: 'var(--space-6)', background: 'var(--status-danger-bg)', color: 'var(--status-danger-fg)', borderRadius: 'var(--radius-lg)', fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
          {error}
          <button onClick={fetchData} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: 'var(--text-link)', cursor: 'pointer', fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-medium)', fontFamily: 'inherit' }}>Retry</button>
        </div>
      )}

      <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-default)', borderRadius: 'var(--radius-xl)', overflow: 'hidden' }}>
        <div style={{ display: 'flex', gap: 'var(--space-3)', padding: 'var(--space-4)', borderBottom: '1px solid var(--border-subtle)', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: 1, minWidth: 200 }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }}><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input type="text" placeholder="Search users..." value={search} onChange={e => setSearch(e.target.value)} style={{ width: '100%', paddingLeft: 36, paddingRight: 'var(--space-3)', height: 'var(--control-height-md)', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-default)', background: 'var(--bg-surface-sunken)', fontSize: 'var(--text-sm)', color: 'var(--text-primary)', outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box' }} />
          </div>
          <select value={roleFilter} onChange={e => setRoleFilter(e.target.value)} aria-label="Filter by role" style={{ height: 'var(--control-height-md)', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-default)', background: 'var(--bg-surface-sunken)', fontSize: 'var(--text-sm)', color: 'var(--text-primary)', padding: '0 var(--space-3)', fontFamily: 'inherit', minWidth: 130, cursor: 'pointer', outline: 'none' }}>
            <option value="all">All Roles</option>
            <option value="admin">Admin</option>
            <option value="agent">Agent</option>
          </select>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border-default)' }}>
                {['User', 'Role', 'Account', 'Joined', 'Actions'].map(h => (
                  <th key={h} style={{ padding: 'var(--space-3) var(--space-4)', textAlign: 'left', fontSize: 'var(--text-xs)', fontWeight: 'var(--font-weight-medium)', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {isSkeleton ? (
                Array.from({ length: 5 }).map((_, i) => <SkeletonRow key={i} cols={5} />)
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ padding: 'var(--space-10)', textAlign: 'center', color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
                    {error ? 'Failed to load users' : 'No users found'}
                  </td>
                </tr>
              ) : (
                users.map(u => (
                  <tr key={u.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: 'var(--space-3) var(--space-4)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                        <div style={{ width: 32, height: 32, borderRadius: '50%', background: 'var(--avatar-default-bg)', color: 'var(--avatar-default-fg)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 'var(--text-xs)', fontWeight: 'var(--font-weight-bold)', flexShrink: 0 }}>
                          {u.displayName.split(' ').map(n => n[0]).join('')}
                        </div>
                        <div>
                          <div style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-medium)' }}>{u.displayName}</div>
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{u.email}</div>
                        </div>
                      </div>
                    </td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-1)', padding: 'var(--space-1) var(--space-2)', borderRadius: 'var(--radius-pill)', fontSize: 'var(--text-xs)', fontWeight: 'var(--font-weight-medium)', ...roleBadgeStyle(u.role), textTransform: 'capitalize' }}>{u.role}</span>
                    </td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)', fontSize: 'var(--text-sm)' }}>{u.accountName}</td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)', fontSize: 'var(--text-xs)', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{new Date(u.joined).toLocaleDateString()}</td>
                    <td style={{ padding: 'var(--space-3) var(--space-4)' }}>
                      <button style={{ background: 'none', border: '1px solid var(--border-default)', borderRadius: 'var(--radius-md)', padding: 'var(--space-1) var(--space-2)', cursor: 'pointer', color: 'var(--status-danger-fg)', fontSize: 'var(--text-xs)', fontFamily: 'inherit', minWidth: 28, minHeight: 28, display: 'flex', alignItems: 'center' }} title="Delete user" aria-label="Delete user">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
