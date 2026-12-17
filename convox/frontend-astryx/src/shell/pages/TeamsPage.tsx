/**
 * Teams — members + invite management (AllPost/LibreDesk parity).
 *
 * Live over /api/team/*: member roster (roles), pending invites, and the
 * invite-by-email flow with role choice. Admin-gated in the shell.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, TextInput, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import type { Department, TeamMember } from '../../inbox/types';
import { AddMemberDialog, DepartmentsPanel, MemberRowActions } from './DepartmentsPanel';
import './pages.css';

const stroke = (children: React.ReactNode, size = 20) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {children}
  </svg>
);

const PlusIcon = () => stroke(<path d="M12 4.5v15m7.5-7.5h-15" />);
const SearchIcon = () => stroke(<path d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />);

function roleTone(role: string): 'success' | 'error' | 'neutral' {
  const r = role.toLowerCase();
  if (r.includes('admin')) return 'error';
  if (r === 'agent') return 'success';
  return 'neutral';
}

function roleName(role: string): string {
  if (role === 'qa_reviewer') return 'QA Reviewer';
  return role.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export interface TeamsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function TeamsPage(_props: TeamsPageProps) {
  const toast = useToast();
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [invites, setInvites] = useState<{ id: string; email: string; role: string; expiresAt: string; createdAt: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'agent' | 'qa_reviewer'>('agent');
  const [inviteLink, setInviteLink] = useState('');
  const [inviting, setInviting] = useState(false);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [myEmail, setMyEmail] = useState('');
  const [addOpen, setAddOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [m, inv] = await Promise.all([api.listTeamMembers(), api.listInvites()]);
      setMembers(m.members ?? []);
      setInvites(inv.invites ?? []);
      try {
        const d = await api.listDepartments();
        setDepartments(d.departments ?? []);
      } catch { /* panel shows empty state */ }
      try {
        const acc = await api.getAccount();
        setIsAdmin(/admin|super/i.test(String(acc.account.role ?? '')));
        setMyEmail(String((acc.account as { userEmail?: string }).userEmail ?? ''));
      } catch { /* backend enforces regardless */ }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load team');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return members;
    return members.filter((m) => m.displayName.toLowerCase().includes(q) || m.email.toLowerCase().includes(q));
  }, [members, search]);

  const invite = async () => {
    const email = inviteEmail.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      toast({ body: 'Enter a valid email address', type: 'error' });
      return;
    }
    setInviting(true);
    try {
      const res = await api.inviteMember({ email, role: inviteRole });
      setInviteLink(res.invite.inviteLink ?? '');
      toast({ body: `Invite created for ${email} — copy the link to send it` });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Invite failed', type: 'error' });
    } finally {
      setInviting(false);
    }
  };

  return (
    <div className="ccx-teams ccx-page">
      <div className="ccx-page__header" data-testid="ccx-teams-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Teams</h1>
          <p className="ccx-page__desc">Members, roles and invitations.</p>
        </div>
      </div>
    <div className="ccx-labels__toolbar">
      <Button
        label="Invite member"
        icon={<PlusIcon />}
        variant="primary"
        onClick={() => setInviteOpen(true)}
        data-testid="teams-invite"
      />
      {isAdmin && (
        <Button label="Add user" variant="ghost" onClick={() => setAddOpen(true)} data-testid="teams-add" />
      )}
      <div className="ccx-labels__toolbar-end">
        <div className="ccx-channels__search">
          <SearchIcon />
          <input
            placeholder="Search members"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            data-testid="teams-search"
          />
        </div>
      </div>
    </div>

    {loading ? (
      <div className="ccx-channels__state" data-testid="teams-loading">Loading team…</div>
    ) : error ? (
      <div className="ccx-channels__state ccx-channels__state--error" data-testid="teams-error">
        {error}
        <Button label="Retry" variant="ghost" onClick={() => void load()} />
      </div>
    ) : (
      <>
        <div className="ccx-labels__list" data-testid="teams-members">
          {visible.map((m) => (
            <div className="ccx-teams__row" key={m.id} data-testid="teams-member">
              <span className="ccx-teams__avatar" style={{ background: `var(--color-channel-api, var(--color-neutral-300))` }} aria-hidden="true">
                {m.displayName.charAt(0).toUpperCase()}
              </span>
              <span className="ccx-teams__name">{m.displayName}</span>
              <span className="ccx-teams__email">{m.email}</span>
              <span className={`ccx-teams__role ccx-teams__role--${roleTone(m.role)}`}>{roleName(m.role)}</span>
              {(m.departments ?? []).length > 0 && (
                <span className="ccx-channels__cred-desc" data-testid="teams-member-departments">{m.departments!.map((d) => d.name).join(', ')}</span>
              )}
              <MemberRowActions member={m} isAdmin={isAdmin} isSelf={!!myEmail && m.email === myEmail} onChanged={() => void load()} />
            </div>
          ))}
          {visible.length === 0 && (
            <div className="ccx-channels__state">No members match your search.</div>
          )}
        </div>

        {invites.length > 0 && (
          <div className="ccx-teams__invites">
            <h4 className="ccx-teams__invites-title">Pending invites</h4>
            <div className="ccx-labels__list">
              {invites.map((inv) => (
                <div className="ccx-teams__row" key={inv.id} data-testid="teams-invite">
                  <span className="ccx-teams__avatar ccx-teams__avatar--pending" aria-hidden="true">@</span>
                  <span className="ccx-teams__name">{inv.email}</span>
                  <span className={`ccx-teams__role ccx-teams__role--${roleTone(inv.role)}`}>{roleName(inv.role)}</span>
                  <span className="ccx-teams__expires">
                    expires {new Date(inv.expiresAt).toLocaleDateString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </>
    )}

    <div className={`ccx-teams__invite-modal${inviteOpen ? ' is-open' : ''}`} data-testid="teams-invite-dialog" role="dialog" aria-modal="true" aria-label="Invite member">
      {inviteOpen && (
        <>
          <button type="button" className="ccx-teams__invite-backdrop" aria-label="Close" onClick={() => { setInviteOpen(false); setInviteLink(''); }} />
          <div className="ccx-teams__invite-panel">
            <h3 className="ccx-teams__invite-title">Invite member</h3>
            <p className="ccx-channels__cred-desc">Invite: the person joins via email link and sets their own password. Use “Add user” (admins) to create the account instantly with a temporary password instead.</p>
            <TextInput autoComplete="off"
              label="Email address"
              placeholder="teammate@company.com"
              value={inviteEmail}
              onChange={setInviteEmail}
              data-testid="teams-invite-email"
            />
            <div className="ccx-teams__invite-role">
              <span className="ccx-services__label">Role</span>
              <label className="ccx-services__check">
                <input type="radio" name="invite-role" checked={inviteRole === 'agent'} onChange={() => setInviteRole('agent')} />
                <span>Agent</span>
              </label>
              <label className="ccx-services__check">
                <input type="radio" name="invite-role" checked={inviteRole === 'qa_reviewer'} onChange={() => setInviteRole('qa_reviewer')} data-testid="teams-invite-role-qa" />
                <span>QA Reviewer</span>
              </label>
              <label className="ccx-services__check">
                <input type="radio" name="invite-role" checked={inviteRole === 'admin'} onChange={() => setInviteRole('admin')} />
                <span>Admin</span>
              </label>
            </div>
            {inviteLink && (
              <div className="ccx-teams__invite-link" data-testid="teams-invite-link">
                <span className="ccx-services__label">Invite link (copy & send)</span>
                <code>{inviteLink}</code>
                <Button label="Copy link" variant="ghost" size="sm" onClick={() => { void navigator.clipboard?.writeText(inviteLink); }} data-testid="teams-invite-copy-link" />
              </div>
            )}
            <div className="ccx-channels__cred-actions">
              <Button label={inviteLink ? 'Done' : 'Cancel'} variant="ghost" onClick={() => { setInviteOpen(false); setInviteLink(''); setInviteEmail(''); setInviteRole('agent'); }} />
              {!inviteLink && <Button label="Send invite" variant="primary" isDisabled={inviting} onClick={() => void invite()} data-testid="teams-invite-send" />}
            </div>
          </div>
        </>
      )}
    </div>

    <AddMemberDialog open={addOpen} onClose={() => setAddOpen(false)} departments={departments} onAdded={() => void load()} />

    <DepartmentsPanel members={members} isAdmin={isAdmin} onChanged={() => void load()} />
  </div>
  );
}
