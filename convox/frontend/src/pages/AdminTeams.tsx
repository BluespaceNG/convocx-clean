import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import * as adminApi from '../api/admin';
import type { AdminTeam } from '../api/types';

function SkeletonCard() {
  return (
    <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-default)', borderRadius: 'var(--radius-xl)', padding: 'var(--space-6)' }}>
      <div style={{ height: 20, width: '60%', background: 'var(--bg-surface-sunken)', borderRadius: 'var(--radius-sm)', marginBottom: 'var(--space-2)' }} />
      <div style={{ height: 14, width: '90%', background: 'var(--bg-surface-sunken)', borderRadius: 'var(--radius-sm)', marginBottom: 'var(--space-4)' }} />
      <div style={{ height: 14, width: '30%', background: 'var(--bg-surface-sunken)', borderRadius: 'var(--radius-sm)' }} />
    </div>
  );
}

export function AdminTeams() {
  const { token } = useAuth();
  const [tab, setTab] = useState<'teams' | 'departments'>('teams');
  const [teams, setTeams] = useState<AdminTeam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const result = await adminApi.getTeams(token);
      setTeams(result.data);
    } catch (err: any) {
      setError(err.message || 'Failed to load teams');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { fetchData(); }, [fetchData]);

  return (
    <div>
      <div style={{ marginBottom: 'var(--space-8)' }}>
        <h1 style={{ fontSize: 'var(--text-2xl)', fontWeight: 'var(--font-weight-bold)', margin: '0 0 var(--space-1)' }}>Teams</h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)', margin: 0 }}>Manage teams and departments across accounts</p>
      </div>

      {error && (
        <div style={{ padding: 'var(--space-4)', marginBottom: 'var(--space-6)', background: 'var(--status-danger-bg)', color: 'var(--status-danger-fg)', borderRadius: 'var(--radius-lg)', fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
          {error}
          <button onClick={fetchData} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: 'var(--interactive-primary)', cursor: 'pointer', fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-medium)', fontFamily: 'inherit' }}>Retry</button>
        </div>
      )}

      <div style={{ display: 'flex', gap: 'var(--space-1)', marginBottom: 'var(--space-6)', background: 'var(--bg-surface-sunken)', padding: 'var(--space-1)', borderRadius: 'var(--radius-lg)', width: 'fit-content' }}>
        {(['teams', 'departments'] as const).map(t => (
          <button key={t} onClick={() => setTab(t)} style={{
            padding: 'var(--space-2) var(--space-4)', borderRadius: 'var(--radius-md)',
            border: 'none', cursor: 'pointer', fontSize: 'var(--text-sm)',
            fontWeight: 'var(--font-weight-medium)', fontFamily: 'inherit',
            background: tab === t ? 'var(--bg-surface)' : 'transparent',
            color: tab === t ? 'var(--text-primary)' : 'var(--text-secondary)',
            boxShadow: tab === t ? 'var(--shadow-sm)' : undefined,
            textTransform: 'capitalize',
          }}>{t}</button>
        ))}
      </div>

      {tab === 'teams' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 320px), 1fr))', gap: 'var(--space-4)' }}>
          {loading && teams.length === 0 ? (
            Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)
          ) : teams.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 'var(--space-16)', color: 'var(--text-muted)', gridColumn: '1 / -1' }}>
              <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginBottom: 'var(--space-4)', opacity: 0.3 }}><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>
              <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--font-weight-semibold)', margin: '0 0 var(--space-2)' }}>No teams found</h3>
              <p style={{ fontSize: 'var(--text-sm)', margin: 0 }}>No account teams have been created yet.</p>
            </div>
          ) : (
            teams.map(team => (
              <div key={team.accountId} style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-default)', borderRadius: 'var(--radius-xl)', padding: 'var(--space-6)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 'var(--space-2)' }}>
                  <h3 style={{ fontSize: 'var(--text-base)', fontWeight: 'var(--font-weight-semibold)', margin: 0 }}>{team.accountName}</h3>
                </div>
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', margin: '0 0 var(--space-4)' }}>Account team</p>
                <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 'var(--space-4)' }}>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginBottom: 'var(--space-2)' }}>
                    Lead: <span style={{ fontWeight: 'var(--font-weight-medium)', color: 'var(--text-primary)' }}>{team.ownerName}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                    <div style={{ width: 28, height: 28, borderRadius: '50%', background: 'var(--avatar-default-bg)', color: 'var(--avatar-default-fg)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px', fontWeight: 'var(--font-weight-bold)', border: '2px solid var(--bg-surface)' }}>
                      {team.ownerName.split(' ').map(n => n[0]).join('')}
                    </div>
                    <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', padding: 'var(--space-1) var(--space-2)', borderRadius: 'var(--radius-pill)', background: 'var(--bg-surface-sunken)' }}>
                      {team.memberCount} {team.memberCount === 1 ? 'member' : 'members'}
                    </span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'departments' && (
        <div style={{ textAlign: 'center', padding: 'var(--space-16)', color: 'var(--text-muted)' }}>
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginBottom: 'var(--space-4)', opacity: 0.3 }}><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
          <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--font-weight-semibold)', margin: '0 0 var(--space-2)' }}>No departments created yet</h3>
          <p style={{ fontSize: 'var(--text-sm)', margin: 0 }}>Departments API coming soon.</p>
        </div>
      )}
    </div>
  );
}
