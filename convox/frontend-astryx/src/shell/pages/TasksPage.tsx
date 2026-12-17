/**
 * Tasks & Follow-ups — workspace-wide CRM tasks view.
 *
 * Tasks are created from a contact preview or here; this page lists open /
 * completed follow-ups, supports "assigned to me" filtering, complete/reopen,
 * delete and a quick add dialog with optional contact link.
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, Dialog, DialogHeader, Layout, LayoutContent, TextInput, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import type { CrmTask, TeamMember, UnifiedContact } from '../../inbox/types';
import { PageHeader, DialogActions, EmptyBlock } from '../ui';
import './pages.css';

export interface TasksPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

const PRIORITIES = [
  { value: 'low', label: 'Low' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
] as const;

function formatWhen(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function TasksPage(_props: TasksPageProps) {
  const toast = useToast();
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'open' | 'done' | 'all'>('open');
  const [mineOnly, setMineOnly] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [contacts, setContacts] = useState<UnifiedContact[]>([]);
  const [newTitle, setNewTitle] = useState('');
  const [newDueAt, setNewDueAt] = useState('');
  const [newPriority, setNewPriority] = useState('normal');
  const [newAssignee, setNewAssignee] = useState('');
  const [newContactId, setNewContactId] = useState('');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listCrmTasks({
        status: statusFilter === 'all' ? undefined : statusFilter,
        assignedTo: mineOnly ? 'me' : undefined,
      });
      setTasks(res.tasks ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load tasks');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, mineOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void api.listTeamMembers().then((r) => setTeam(r.members ?? [])).catch(() => setTeam([]));
    void api.listContacts().then((r) => setContacts(r.contacts ?? [])).catch(() => setContacts([]));
  }, []);

  const toggle = async (task: CrmTask) => {
    setBusyId(task.id);
    const next = task.status === 'done' ? 'open' : 'done';
    try {
      const res = await api.updateCrmTask(task.id, { status: next });
      if (statusFilter === 'all') {
        setTasks((prev) => prev.map((t) => (t.id === task.id ? res.task : t)));
      } else {
        await load();
      }
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not update task', type: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (id: string) => {
    setBusyId(id);
    try {
      await api.deleteCrmTask(id);
      setTasks((prev) => prev.filter((t) => t.id !== id));
      toast({ body: 'Task deleted' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not delete task', type: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const openCreate = () => {
    setNewTitle('');
    setNewDueAt('');
    setNewPriority('normal');
    setNewAssignee('');
    setNewContactId('');
    setCreateOpen(true);
  };

  const createTask = async () => {
    if (!newTitle.trim()) return;
    setCreating(true);
    try {
      await api.createCrmTask({
        title: newTitle.trim(),
        contactId: newContactId || undefined,
        dueAt: newDueAt ? new Date(newDueAt).toISOString() : null,
        priority: newPriority,
        assignedTo: newAssignee || null,
      });
      toast({ body: 'Task created' });
      setCreateOpen(false);
      await load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not create task', type: 'error' });
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="ccx-tasks-page ccx-page">
      <PageHeader
        title="Tasks & Follow-ups"
        description="Every CRM task across contacts — due dates, owners and status in one place."
        testId="ccx-tasks-page-header"
        actions={
          <>
            <Button label={loading ? 'Refreshing…' : 'Refresh'} variant="ghost" size="sm" isDisabled={loading} onClick={() => void load()} data-testid="tasks-refresh" />
            <Button label="Add task" variant="primary" onClick={openCreate} data-testid="tasks-add" />
          </>
        }
      />

      <div className="ccx-tasks-page__filters" data-testid="tasks-filters">
        <div className="ccx-tasks-page__seg" role="group" aria-label="Task status">
          {([
            { value: 'open', label: 'Open' },
            { value: 'done', label: 'Completed' },
            { value: 'all', label: 'All' },
          ] as const).map((f) => (
            <button
              key={f.value}
              type="button"
              className={`ccx-tasks-page__seg-btn${statusFilter === f.value ? ' is-active' : ''}`}
              aria-pressed={statusFilter === f.value}
              onClick={() => setStatusFilter(f.value)}
              data-testid={`tasks-status-${f.value}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <label className="ccx-tasks-page__mine">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} data-testid="tasks-mine" />
          <span>Assigned to me</span>
        </label>
      </div>

      {loading ? (
        <div className="ccx-channels__state" data-testid="tasks-loading">Loading tasks…</div>
      ) : error ? (
        <div className="ccx-channels__state ccx-channels__state--error" data-testid="tasks-error">
          {error}
          <Button label="Retry" variant="ghost" onClick={() => void load()} />
        </div>
      ) : tasks.length === 0 ? (
        <EmptyBlock testId="tasks-empty">
          No tasks for this filter yet — add a follow-up here or from a contact preview.
        </EmptyBlock>
      ) : (
        <div className="ccx-tasks-page__list" data-testid="tasks-list">
          {tasks.map((task) => {
            const done = task.status === 'done';
            const overdue = !done && Boolean(task.due_at) && new Date(task.due_at as string).getTime() < Date.now();
            return (
              <div className={`ccx-contact-task ccx-tasks-page__row${done ? ' is-done' : ''}${overdue ? ' is-overdue' : ''}`} key={task.id} data-testid={`task-row-${task.id}`}>
                <button
                  type="button"
                  className={`ccx-contact-task__check${done ? ' is-done' : ''}`}
                  aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
                  disabled={busyId === task.id}
                  onClick={() => void toggle(task)}
                  data-testid={`task-toggle-${task.id}`}
                >
                  {done ? '✓' : ''}
                </button>
                <div className="ccx-contact-task__body">
                  <div className="ccx-contact-task__title">{task.title}</div>
                  <div className="ccx-contact-task__meta">
                    {task.priority && task.priority !== 'normal' && (
                      <span className={`ccx-contact-task__priority ccx-contact-task__priority--${task.priority}`}>{task.priority}</span>
                    )}
                    <span>{task.due_at ? `Due ${formatWhen(task.due_at)}` : 'No due date'}</span>
                    {task.assigned_to_name && <span>· {task.assigned_to_name}</span>}
                    {task.contact_id && (
                      <a className="ccx-tasks-page__link" href={`#/contacts?contact=${encodeURIComponent(task.contact_id)}`}>
                        {task.contact_name || 'Contact'}
                      </a>
                    )}
                    {task.company_name && <span>· {task.company_name}</span>}
                  </div>
                </div>
                <button
                  type="button"
                  className="ccx-contact-task__remove"
                  aria-label={`Delete task ${task.title}`}
                  disabled={busyId === task.id}
                  onClick={() => void remove(task.id)}
                  data-testid={`task-delete-${task.id}`}
                >
                  ×
                </button>
              </div>
            );
          })}
        </div>
      )}

      <Dialog isOpen={createOpen} onOpenChange={setCreateOpen} width={480}>
        <Layout
          header={<DialogHeader title="Add task" onOpenChange={() => setCreateOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <TextInput autoComplete="off" label="Task" value={newTitle} onChange={setNewTitle} placeholder="Follow up about…" data-testid="tasks-new-title" />
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Due date</span>
                  <input className="ccx-ui-select" type="datetime-local" value={newDueAt} onChange={(e) => setNewDueAt(e.target.value)} data-testid="tasks-new-due" />
                </label>
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Priority</span>
                  <select className="ccx-templates__wa-select" value={newPriority} onChange={(e) => setNewPriority(e.target.value)} data-testid="tasks-new-priority">
                    {PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                  </select>
                </label>
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Assignee</span>
                  <select className="ccx-templates__wa-select" value={newAssignee} onChange={(e) => setNewAssignee(e.target.value)} data-testid="tasks-new-assignee">
                    <option value="">Unassigned</option>
                    {team.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
                  </select>
                </label>
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Related contact</span>
                  <select className="ccx-templates__wa-select" value={newContactId} onChange={(e) => setNewContactId(e.target.value)} data-testid="tasks-new-contact">
                    <option value="">No contact</option>
                    {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}{c.email ? ` · ${c.email}` : ''}</option>)}
                  </select>
                </label>
                <DialogActions>
                  <Button label="Cancel" variant="ghost" onClick={() => setCreateOpen(false)} />
                  <Button label={creating ? 'Creating…' : 'Create task'} variant="primary" isDisabled={creating || !newTitle.trim()} onClick={() => void createTask()} data-testid="tasks-new-save" />
                </DialogActions>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>
    </div>
  );
}
