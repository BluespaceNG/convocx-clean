/**
 * Departments (teams) + direct-add user — shared by Workspace Settings → Team
 * and the standalone Teams page.
 *
 * A department is a shared-inbox grouping of agents (users) inside the
 * workspace: e.g. Support, Sales. Workspace admins create departments, add
 * or remove agents, and can also add a brand-new agent directly (account
 * created immediately, one-time temporary password shown once).
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, Dialog, DialogHeader, Layout, LayoutContent, TextInput, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import type { Department, TeamMember } from '../../inbox/types';
import './pages.css';

export interface DepartmentsPanelProps {
  members: TeamMember[];
  isAdmin: boolean;
  /** Reload members in the parent after membership changes. */
  onChanged?: () => void;
}

export function DepartmentsPanel({ members, isAdmin, onChanged }: DepartmentsPanelProps) {
  const toast = useToast();
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [addPick, setAddPick] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { departments: rows } = await api.listDepartments();
      setDepartments(rows ?? []);
    } catch {
      setDepartments([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    if (!newName.trim()) return;
    setCreating(true);
    try {
      await api.createDepartment({ name: newName.trim() });
      toast({ body: `Department “${newName.trim()}” created` });
      setNewName('');
      await load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not create department', type: 'error' });
    } finally {
      setCreating(false);
    }
  };

  const addMember = async (dept: Department) => {
    const userId = addPick[dept.id];
    if (!userId) return;
    try {
      await api.addDepartmentMember(dept.id, userId);
      await load();
      onChanged?.();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not add member', type: 'error' });
    }
  };

  const removeMember = async (dept: Department, userId: string) => {
    try {
      await api.removeDepartmentMember(dept.id, userId);
      await load();
      onChanged?.();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not remove member', type: 'error' });
    }
  };

  const destroy = async (dept: Department) => {
    try {
      await api.deleteDepartment(dept.id);
      toast({ body: `Department “${dept.name}” deleted` });
      setConfirmDelete(null);
      await load();
      onChanged?.();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not delete department', type: 'error' });
    }
  };

  const availableFor = (dept: Department) =>
    members.filter((m) => !dept.members.some((dm) => dm.id === m.id));

  return (
    <section className="ccx-wssettings__card" data-testid="departments-panel">
      <div className="ccx-wssettings__card-head">
        <div>
          <h2 className="ccx-templates__wa-title">Departments</h2>
          <p className="ccx-channels__cred-desc">Teams (shared inboxes) that group agents — e.g. Support or Sales. Agents can belong to several departments.</p>
        </div>
      </div>

      {isAdmin && (
        <div className="ccx-departments__create" data-testid="departments-create-row">
          <TextInput autoComplete="off" label="New department name" placeholder="e.g. Support" value={newName} onChange={setNewName} data-testid="departments-name" />
          <Button label="Create department" variant="primary" isDisabled={creating || !newName.trim()} onClick={() => void create()} data-testid="departments-create" />
        </div>
      )}

      {loading ? (
        <div className="ccx-channels__state">Loading departments…</div>
      ) : departments.length === 0 ? (
        <p className="ccx-channels__cred-desc" data-testid="departments-empty">
          No departments yet{isAdmin ? ' — create your first team above (e.g. Support) and add agents to it.' : '.'}
        </p>
      ) : (
        <div className="ccx-departments__list" data-testid="departments-list">
          {departments.map((dept) => (
            <div className="ccx-departments__row" key={dept.id} data-testid="department-row">
              <div className="ccx-departments__head">
                <strong>{dept.name}</strong>
                <span className="ccx-channels__cred-desc">{dept.members.length} agent{dept.members.length === 1 ? '' : 's'}</span>
                {isAdmin && (confirmDelete === dept.id ? (
                  <span className="ccx-departments__confirm">
                    <span className="ccx-channels__cred-desc">Delete this department?</span>
                    <Button label="Delete" variant="destructive" size="sm" onClick={() => void destroy(dept)} data-testid={`department-delete-confirm-${dept.id}`} />
                    <Button label="Keep" variant="ghost" size="sm" onClick={() => setConfirmDelete(null)} />
                  </span>
                ) : (
                  <Button label="Delete" variant="ghost" size="sm" onClick={() => setConfirmDelete(dept.id)} data-testid={`department-delete-${dept.id}`} />
                ))}
              </div>
              {dept.description && <p className="ccx-channels__cred-desc">{dept.description}</p>}
              <div className="ccx-departments__members">
                {dept.members.length === 0 && <span className="ccx-channels__cred-desc">No agents yet.</span>}
                {dept.members.map((m) => (
                  <span className="ccx-departments__chip" key={m.id} data-testid="department-member-chip">
                    {m.displayName}
                    {isAdmin && (
                      <button
                        type="button"
                        className="ccx-departments__chip-x"
                        aria-label={`Remove ${m.displayName}`}
                        onClick={() => void removeMember(dept, m.id)}
                        data-testid={`department-member-remove-${m.id}`}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
              {isAdmin && (
                <div className="ccx-departments__add">
                  <select
                    className="ccx-templates__wa-select"
                    value={addPick[dept.id] ?? ''}
                    onChange={(e) => setAddPick((p) => ({ ...p, [dept.id]: e.target.value }))}
                    data-testid={`department-add-select-${dept.id}`}
                    aria-label={`Add agent to ${dept.name}`}
                  >
                    <option value="">Select an agent…</option>
                    {availableFor(dept).map((m) => (
                      <option key={m.id} value={m.id}>{m.displayName} ({m.email})</option>
                    ))}
                  </select>
                  <Button label="Add" variant="ghost" size="sm" isDisabled={!addPick[dept.id]} onClick={() => void addMember(dept)} data-testid={`department-add-${dept.id}`} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export interface AddMemberDialogProps {
  open: boolean;
  onClose: () => void;
  departments: Department[];
  onAdded: () => void;
}

/** Admin direct-add: creates the agent account immediately (no invite link
 *  wait) and shows the one-time temporary password once. */
export function AddMemberDialog({ open, onClose, departments, onAdded }: AddMemberDialogProps) {
  const toast = useToast();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'admin' | 'agent' | 'qa_reviewer'>('agent');
  const [departmentId, setDepartmentId] = useState('');
  const [saving, setSaving] = useState(false);
  const [tempPassword, setTempPassword] = useState('');

  const reset = () => {
    setDisplayName('');
    setEmail('');
    setRole('agent');
    setDepartmentId('');
    setTempPassword('');
  };

  const close = () => {
    reset();
    onClose();
  };

  const save = async () => {
    if (!displayName.trim() || !email.trim()) return;
    setSaving(true);
    try {
      const res = await api.addTeamMember({
        email: email.trim(),
        displayName: displayName.trim(),
        role,
        ...(departmentId ? { departmentId } : {}),
      });
      setTempPassword(res.temporaryPassword);
      onAdded();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not add user', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog isOpen={open} onOpenChange={(o) => !o && close()} width={480}>
      <Layout
        header={<DialogHeader title="Add user" onOpenChange={() => close()} />}
        content={
          <LayoutContent>
            <div className="ccx-templates__editor">
              <p className="ccx-channels__cred-desc">
                <strong>Add user</strong> creates the account immediately with a one-time temporary password.
                Use <strong>Invite member</strong> instead when the person should join via email link and set their own password.
              </p>
              {tempPassword ? (
                <>
                  <p className="ccx-channels__cred-desc" data-testid="add-member-done">
                    User created. Share this one-time temporary password securely — they should reset it after first sign-in.
                  </p>
                  <div className="ccx-teams__invite-link" data-testid="add-member-temp">
                    <span className="ccx-services__label">Temporary password</span>
                    <code>{tempPassword}</code>
                    <Button label="Copy password" variant="ghost" size="sm" onClick={() => { void navigator.clipboard?.writeText(tempPassword); }} data-testid="add-member-copy" />
                  </div>
                  <div className="ccx-channels__cred-actions">
                    <Button label="Done" variant="primary" onClick={close} data-testid="add-member-done-close" />
                  </div>
                </>
              ) : (
                <>
                  <TextInput autoComplete="off" label="Full name" placeholder="Agent name" value={displayName} onChange={setDisplayName} data-testid="add-member-name" />
                  <TextInput autoComplete="off" label="Email" placeholder="agent@company.com" value={email} onChange={setEmail} data-testid="add-member-email" />
                  <label className="ccx-notifications__pref" data-testid="add-member-role-agent">
                    <input type="radio" name="add-role" checked={role === 'agent'} onChange={() => setRole('agent')} />
                    <span className="ccx-notifications__pref-text"><strong>Agent</strong><span>Works conversations in the inbox.</span></span>
                  </label>
                  <label className="ccx-notifications__pref" data-testid="add-member-role-qa">
                    <input type="radio" name="add-role" checked={role === 'qa_reviewer'} onChange={() => setRole('qa_reviewer')} />
                    <span className="ccx-notifications__pref-text"><strong>QA Reviewer</strong><span>Reviews recorded calls and scores agents; no inbox or billing access.</span></span>
                  </label>
                  <label className="ccx-notifications__pref" data-testid="add-member-role-admin">
                    <input type="radio" name="add-role" checked={role === 'admin'} onChange={() => setRole('admin')} />
                    <span className="ccx-notifications__pref-text"><strong>Admin</strong><span>Can manage members, departments and workspace settings.</span></span>
                  </label>
                  {departments.length > 0 && (
                    <label className="ccx-templates__field">
                      <span className="ccx-templates__field-label">Department (optional)</span>
                      <select className="ccx-templates__wa-select" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} data-testid="add-member-department">
                        <option value="">No department</option>
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>{d.name}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="ccx-channels__cred-actions">
                    <Button label="Cancel" variant="ghost" onClick={close} />
                    <Button label="Add user" variant="primary" isDisabled={saving || !displayName.trim() || !email.trim()} onClick={() => void save()} data-testid="add-member-submit" />
                  </div>
                </>
              )}
            </div>
          </LayoutContent>
        }
      />
    </Dialog>
  );
}


export interface MemberEditDialogProps {
  member: TeamMember | null;
  onClose: () => void;
  onSaved: () => void;
}

/** Admin edit for an existing member: display name, role (agent/admin),
 *  and suspension status. Suspended members cannot sign in or use the API. */
export function MemberEditDialog({ member, onClose, onSaved }: MemberEditDialogProps) {
  const toast = useToast();
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<'admin' | 'agent' | 'qa_reviewer'>('agent');
  const [status, setStatus] = useState<'active' | 'suspended'>('active');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (member) {
      setDisplayName(member.displayName ?? '');
      setRole(member.role === 'qa_reviewer' ? 'qa_reviewer' : member.role?.includes('admin') ? 'admin' : 'agent');
      setStatus(member.status === 'suspended' ? 'suspended' : 'active');
    }
  }, [member]);

  const save = async () => {
    if (!member) return;
    setSaving(true);
    try {
      await api.updateTeamMember(member.id, { displayName: displayName.trim() || undefined, role, status });
      toast({ body: 'Member updated' });
      onSaved();
      onClose();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not update member', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog isOpen={member != null} onOpenChange={(o) => !o && onClose()} width={460}>
      <Layout
        header={<DialogHeader title={`Edit member — ${member?.displayName ?? ''}`} onOpenChange={() => onClose()} />}
        content={
          <LayoutContent>
            <div className="ccx-templates__editor">
              <TextInput autoComplete="off" label="Display name" value={displayName} onChange={setDisplayName} data-testid="member-edit-name" />
              <label className="ccx-notifications__pref" data-testid="member-edit-role-agent">
                <input type="radio" name="member-role" checked={role === 'agent'} onChange={() => setRole('agent')} />
                <span className="ccx-notifications__pref-text"><strong>Agent</strong><span>Works conversations in the inbox.</span></span>
              </label>
              <label className="ccx-notifications__pref" data-testid="member-edit-role-qa">
                <input type="radio" name="member-role" checked={role === 'qa_reviewer'} onChange={() => setRole('qa_reviewer')} />
                <span className="ccx-notifications__pref-text"><strong>QA Reviewer</strong><span>Reviews recorded calls and scores agents; no inbox or billing access.</span></span>
              </label>
              <label className="ccx-notifications__pref" data-testid="member-edit-role-admin">
                <input type="radio" name="member-role" checked={role === 'admin'} onChange={() => setRole('admin')} />
                <span className="ccx-notifications__pref-text"><strong>Admin</strong><span>Can manage members, departments and workspace settings.</span></span>
              </label>
              <label className="ccx-notifications__pref">
                <input type="checkbox" checked={status === 'suspended'} onChange={(e) => setStatus(e.target.checked ? 'suspended' : 'active')} data-testid="member-edit-suspended" />
                <span className="ccx-notifications__pref-text"><strong>Suspend member</strong><span>Blocks sign-in and API access until reactivated. Their conversations stay intact.</span></span>
              </label>
              <div className="ccx-channels__cred-actions">
                <Button label="Cancel" variant="ghost" onClick={onClose} />
                <Button label="Save changes" variant="primary" isDisabled={saving} onClick={() => void save()} data-testid="member-edit-save" />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>
  );
}

export interface MemberRowActionsProps {
  member: TeamMember;
  isAdmin: boolean;
  isSelf: boolean;
  onChanged: () => void;
}

/** Per-member admin actions for team tables: Edit · Suspend/Activate · Remove. */
export function MemberRowActions({ member, isAdmin, isSelf, onChanged }: MemberRowActionsProps) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!isAdmin) return <span className="ccx-channels__cred-desc">{member.status === 'suspended' ? 'Suspended' : '—'}</span>;
  const suspended = member.status === 'suspended';

  const toggleSuspend = async () => {
    setBusy(true);
    try {
      await api.updateTeamMember(member.id, { status: suspended ? 'active' : 'suspended' });
      toast({ body: suspended ? 'Member reactivated' : 'Member suspended — they can no longer sign in' });
      onChanged();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Update failed', type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api.removeTeamMember(member.id);
      toast({ body: 'Member removed from workspace' });
      onChanged();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Remove failed', type: 'error' });
      setConfirmRemove(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="ccx-departments__add" data-testid={`member-actions-${member.id}`}>
      <Button label="Edit" variant="ghost" size="sm" onClick={() => setEditing(true)} data-testid={`member-edit-${member.id}`} />
      {!isSelf && (
        <Button label={suspended ? 'Activate' : 'Suspend'} variant="ghost" size="sm" isDisabled={busy} onClick={() => void toggleSuspend()} data-testid={`member-suspend-${member.id}`} />
      )}
      {!isSelf && (confirmRemove ? (
        <>
          <span className="ccx-channels__cred-desc">Remove?</span>
          <Button label="Remove" variant="destructive" size="sm" isDisabled={busy} onClick={() => void remove()} data-testid={`member-remove-confirm-${member.id}`} />
          <Button label="Keep" variant="ghost" size="sm" onClick={() => setConfirmRemove(false)} />
        </>
      ) : (
        <Button label="Remove" variant="ghost" size="sm" isDisabled={busy} onClick={() => setConfirmRemove(true)} data-testid={`member-remove-${member.id}`} />
      ))}
      {suspended && <span className="ccx-channels__cred-desc">Suspended</span>}
      <MemberEditDialog member={editing ? member : null} onClose={() => setEditing(false)} onSaved={onChanged} />
    </span>
  );
}

