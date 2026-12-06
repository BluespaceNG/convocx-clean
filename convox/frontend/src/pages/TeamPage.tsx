import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { get, post } from '../api/client';
import { EmptyState } from '../components/EmptyState';
import { ErrorDisplay } from '../components/ErrorDisplay';
import '../styles/teams.css';

interface TeamMember {
  id: string;
  email: string;
  displayName: string;
  role: string;
  avatarUrl: string | null;
  createdAt: string;
}

interface TeamInvite {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  createdAt: string;
}

interface MembersResponse {
  members: TeamMember[];
}

interface InvitesResponse {
  invites: TeamInvite[];
}

interface InviteResponse {
  invite: {
    email: string;
    role: string;
    expiresAt: string;
    inviteLink: string;
  };
}

const AVATAR_COLORS = [
  { background: 'var(--color-primary-100)', color: 'var(--color-primary-700)' },
  { background: 'var(--color-accent-100)', color: 'var(--color-accent-700)' },
  { background: 'var(--color-warning-100)', color: 'var(--color-warning-700)' },
  { background: 'var(--color-neutral-200)', color: 'var(--color-neutral-600)' },
];

const CHANNELS = [
  { id: 'whatsapp', name: 'WhatsApp', color: 'var(--color-channel-whatsapp)' },
  { id: 'instagram', name: 'Instagram', color: 'var(--color-channel-instagram)' },
  { id: 'messenger', name: 'Messenger', color: 'var(--color-channel-messenger)' },
  { id: 'email', name: 'Email', color: 'var(--color-channel-email)' },
];

const DEPARTMENTS = ['Sales', 'Support', 'Marketing', 'Engineering'];

const PERMISSIONS: { id: string; label: string }[] = [
  { id: 'view', label: 'View conversations' },
  { id: 'reply', label: 'Reply to conversations' },
  { id: 'assign', label: 'Assign conversations' },
  { id: 'channels', label: 'Manage channels' },
  { id: 'team', label: 'Manage team members' },
  { id: 'billing', label: 'Billing & workspace settings' },
];

function rolePermissions(role: string): Set<string> {
  if (role === 'owner') return new Set(PERMISSIONS.map((p) => p.id));
  if (role === 'admin') return new Set(['view', 'reply', 'assign', 'channels', 'team']);
  return new Set(['view', 'reply']);
}

function initials(name: string): string {
  const parts = name.replace(/^@/, '').split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0]?.slice(0, 2) || '??').toUpperCase();
}

function roleBadgeClass(role: string): string {
  if (role === 'owner') return 'badge badge-owner';
  if (role === 'admin') return 'badge badge-admin';
  return 'badge badge-agent';
}

function roleLabel(role: string): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

function ChannelIcon({ id }: { id: string }) {
  const paths: Record<string, React.ReactNode> = {
    whatsapp: <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />,
    instagram: <><rect x="2" y="2" width="20" height="20" rx="5" ry="5" /><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" /><line x1="17.5" y1="6.5" x2="17.51" y2="6.5" /></>,
    messenger: <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" />,
    email: <><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 4-10 8L2 4" /></>,
  };
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[id] ?? <circle cx="12" cy="12" r="10" />}
    </svg>
  );
}

export function TeamPage() {
  const { token, account } = useAuth();
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [invites, setInvites] = useState<TeamInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('agent');
  const [inviteDepartment, setInviteDepartment] = useState(DEPARTMENTS[0]);
  const [inviteChannels, setInviteChannels] = useState<string[]>(['whatsapp', 'email']);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteSuccess, setInviteSuccess] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const [drawerMember, setDrawerMember] = useState<TeamMember | null>(null);

  const modalRef = useRef<HTMLDivElement>(null);

  const fetchData = useCallback(async () => {
    if (!token) return;
    try {
      setLoading(true);
      setError(null);
      const [m, i] = await Promise.all([
        get<MembersResponse>('/teams/members', token),
        get<InvitesResponse>('/teams/invites', token),
      ]);
      setMembers(m.members);
      setInvites(i.invites);
    } catch (err: any) {
      setError(err.message || 'Failed to load team data');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const openInvite = () => {
    setInviteName('');
    setInviteEmail('');
    setInviteRole('agent');
    setInviteDepartment(DEPARTMENTS[0]);
    setInviteChannels(['whatsapp', 'email']);
    setInviteError(null);
    setInviteSuccess(null);
    setInviteOpen(true);
  };

  const closeInvite = () => {
    if (inviteLoading) return;
    setInviteOpen(false);
  };

  const toggleChannel = (id: string) => {
    setInviteChannels((prev) =>
      prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id],
    );
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !inviteEmail) return;

    setInviteLoading(true);
    setInviteError(null);
    setInviteSuccess(null);

    try {
      const result = await post<InviteResponse>('/teams/invite', {
        email: inviteEmail,
        role: inviteRole,
      }, token);
      setInviteSuccess(`Invite sent to ${result.invite.email}`);
      setInviteName('');
      setInviteEmail('');
      fetchData();
    } catch (err: any) {
      setInviteError(err.message || 'Failed to send invite');
    } finally {
      setInviteLoading(false);
    }
  };

  const handleDeleteInvite = async (inviteId: string) => {
    if (!token) return;
    try {
      await fetch(`/api/teams/invites/${inviteId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      fetchData();
    } catch (err) {
      // ignore
    }
  };

  const handleRemoveMember = async (userId: string) => {
    if (!token) return;
    if (!confirm('Remove this team member?')) return;
    try {
      await fetch(`/api/teams/members/${userId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      setDrawerMember(null);
      fetchData();
    } catch (err) {
      // ignore
    }
  };

  const handleDeactivate = () => {
    if (drawerMember) handleRemoveMember(drawerMember.id);
  };

  // Focus trap + Esc close for the invite modal.
  useEffect(() => {
    if (!inviteOpen) return;
    const focusFirst = () => {
      if (modalRef.current) {
        const first = modalRef.current.querySelector<HTMLElement>(
          'input, select, textarea, button:not([data-close])',
        );
        first?.focus();
      }
    };
    focusFirst();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeInvite();
        return;
      }
      if (e.key !== 'Tab' || !modalRef.current) return;
      const focusables = modalRef.current.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [inviteOpen]);

  // Esc close for the member drawer + body scroll lock for both overlays.
  useEffect(() => {
    if (!drawerMember) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerMember(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawerMember]);

  useEffect(() => {
    if (inviteOpen || drawerMember) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [inviteOpen, drawerMember]);

  const maxUsers = account?.limits.users ?? 1;
  const currentCount = members.length + invites.length;

  return (
    <div className="page-teams">
      <div className="main">
        <div className="main-header">
          <h1>Team</h1>
          <div className="header-actions">
            <span className="member-count">{members.length} members</span>
            <button type="button" className="btn btn-primary" onClick={openInvite}>
              Add Team Member
            </button>
          </div>
        </div>

        <div className="main-content">
          <p className="page-desc">
            Manage team members who have access to this workspace &middot;{' '}
            {currentCount}/{maxUsers === Infinity ? 'Unlimited' : maxUsers} seats used
          </p>

          {loading ? (
            <div aria-busy="true" aria-label="Loading team members">
              {[140, 110, 160].map((w) => (
                <div className="member-card" key={w}>
                  <div className="skeleton skeleton-avatar" />
                  <div style={{ flex: 1 }}>
                    <div className="skeleton skeleton-text" style={{ width: w, marginBottom: 6 }} />
                    <div className="skeleton skeleton-text skeleton-text-short" />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            <ErrorDisplay message={error} onRetry={fetchData} inline />
          ) : members.length === 0 ? (
            <EmptyState
              icon="team"
              title="No team members yet"
              description="Invite your teammates to collaborate on conversations."
            />
          ) : (
            <div className="member-list">
              {members.map((m, idx) => (
                <div
                  key={m.id}
                  className="member-card member-card-clickable"
                  role="button"
                  tabIndex={0}
                  onClick={() => setDrawerMember(m)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setDrawerMember(m);
                    }
                  }}
                  aria-label={`View details for ${m.displayName || m.email}`}
                >
                  <div className="member-avatar" style={AVATAR_COLORS[idx % AVATAR_COLORS.length]}>
                    {initials(m.displayName || m.email)}
                  </div>
                  <div className="member-info">
                    <div className="name">{m.displayName}</div>
                    <div className="email">{m.email}</div>
                  </div>
                  <span className={roleBadgeClass(m.role)}>{roleLabel(m.role)}</span>
                  <span className="joined">
                    Joined {new Date(m.createdAt).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
                  </span>
                  {m.role !== 'admin' && (
                    <button
                      className="icon-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemoveMember(m.id);
                      }}
                      title="Remove member"
                      aria-label="Remove member"
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                      </svg>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {invites.length > 0 && (
            <>
              <h2 className="section-title">Pending Invites ({invites.length})</h2>
              {invites.map((inv) => (
                <div key={inv.id} className="pending-row">
                  <span style={{ flex: 1, fontWeight: 'var(--font-weight-medium)' }}>{inv.email}</span>
                  <span className={roleBadgeClass(inv.role)}>{roleLabel(inv.role)}</span>
                  <span className="status-text">
                    Expires {new Date(inv.expiresAt).toLocaleDateString()}
                  </span>
                  <button
                    className="btn btn-ghost btn-sm"
                    style={{ color: 'var(--color-danger-500)' }}
                    onClick={() => handleDeleteInvite(inv.id)}
                    title="Cancel invite"
                    aria-label="Cancel invite"
                  >
                    Cancel
                  </button>
                </div>
              ))}
            </>
          )}

          <div className="info-box">
            <h3>Role Permissions</h3>
            <ul>
              <li><strong>Owner</strong> — Full access: manage workspace, billing, team, channels</li>
              <li><strong>Admin</strong> — Manage channels, team members, conversations</li>
              <li><strong>Agent</strong> — View and respond to assigned conversations</li>
            </ul>
          </div>
        </div>
      </div>

      {inviteOpen && (
        <div
          className="modal-backdrop show"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeInvite();
          }}
        >
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="invite-modal-title"
            ref={modalRef}
          >
            <div className="modal-header">
              <div className="modal-icon-chip" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/>
                </svg>
              </div>
              <div className="modal-title-block">
                <h2 id="invite-modal-title">Add Team Member</h2>
                <p className="modal-subtitle">Invite a teammate to collaborate on conversations.</p>
              </div>
              <button
                type="button"
                className="icon-btn modal-close"
                data-close
                onClick={closeInvite}
                aria-label="Close dialog"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>

            {inviteSuccess ? (
              <div className="modal-body modal-success">
                <div className="success-check" aria-hidden="true">
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>
                  </svg>
                </div>
                <p>{inviteSuccess}</p>
                <button type="button" className="btn btn-primary" onClick={() => { setInviteSuccess(null); setInviteOpen(false); }}>
                  Done
                </button>
              </div>
            ) : (
              <form onSubmit={handleInvite} noValidate>
                <div className="modal-body">
                  <div className="form-grid">
                    <div className="form-group">
                      <label htmlFor="invite-name">Full Name</label>
                      <input
                        id="invite-name"
                        type="text"
                        value={inviteName}
                        onChange={(e) => setInviteName(e.target.value)}
                        placeholder="Jane Cooper"
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor="invite-email">Email</label>
                      <input
                        id="invite-email"
                        type="email"
                        required
                        value={inviteEmail}
                        onChange={(e) => setInviteEmail(e.target.value)}
                        placeholder="colleague@example.com"
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor="invite-role-select">Role</label>
                      <select
                        id="invite-role-select"
                        value={inviteRole}
                        onChange={(e) => setInviteRole(e.target.value)}
                      >
                        <option value="agent">Agent</option>
                        <option value="admin">Admin</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label htmlFor="invite-department-select">Department</label>
                      <select
                        id="invite-department-select"
                        value={inviteDepartment}
                        onChange={(e) => setInviteDepartment(e.target.value)}
                      >
                        {DEPARTMENTS.map((d) => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <fieldset className="channel-permissions">
                    <legend>Channel Permissions</legend>
                    <div className="channel-cards">
                      {CHANNELS.map((c) => {
                        const checked = inviteChannels.includes(c.id);
                        return (
                          <label
                            key={c.id}
                            className={`channel-card${checked ? ' checked' : ''}`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleChannel(c.id)}
                              className="sr-only"
                            />
                            <span className="channel-icon" style={{ color: c.color }}>
                              <ChannelIcon id={c.id} />
                            </span>
                            <span className="channel-name">{c.name}</span>
                            <span className="check" aria-hidden="true">
                              {checked && (
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="20 6 9 17 4 12"/>
                                </svg>
                              )}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>

                  {inviteError && (
                    <div style={{ marginTop: 'var(--space-3)' }}>
                      <ErrorDisplay message={inviteError} inline />
                    </div>
                  )}
                </div>

                <div className="modal-footer">
                  <button type="button" className="btn btn-ghost" onClick={closeInvite}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={inviteLoading}>
                    {inviteLoading ? 'Sending Invite…' : 'Invite Member'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {drawerMember && (
        <MemberDrawer
          member={drawerMember}
          onClose={() => setDrawerMember(null)}
          onDeactivate={handleDeactivate}
        />
      )}
    </div>
  );
}

function MemberDrawer({
  member,
  onClose,
  onDeactivate,
}: {
  member: TeamMember;
  onClose: () => void;
  onDeactivate: () => void;
}) {
  const [perms, setPerms] = useState<Set<string>>(() => rolePermissions(member.role));

  const togglePerm = (id: string) => {
    setPerms((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div
      className="drawer-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        className="member-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-title"
      >
        <div className="drawer-header">
          <div className="member-avatar drawer-avatar">
            {initials(member.displayName || member.email)}
          </div>
          <button
            type="button"
            className="icon-btn drawer-close"
            onClick={onClose}
            aria-label="Close panel"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>

        <div className="drawer-body">
          <div className="drawer-section">
            <h2 id="drawer-title" className="drawer-name">{member.displayName}</h2>
            <p className="drawer-email">{member.email}</p>
            <div className="drawer-meta">
              <span className={roleBadgeClass(member.role)}>{roleLabel(member.role)}</span>
              <span className="status-text">
                Joined {new Date(member.createdAt).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
              </span>
            </div>
          </div>

          <div className="drawer-section">
            <h3 className="drawer-section-title">Permissions</h3>
            <div className="permission-list">
              {PERMISSIONS.map((p) => (
                <label key={p.id} className="permission-row">
                  <input
                    type="checkbox"
                    checked={perms.has(p.id)}
                    onChange={() => togglePerm(p.id)}
                  />
                  <span>{p.label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        <div className="drawer-footer">
          <button type="button" className="btn btn-danger" onClick={onDeactivate}>
            Deactivate
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Save
          </button>
        </div>
      </aside>
    </div>
  );
}
