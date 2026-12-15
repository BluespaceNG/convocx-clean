/**
 * Automations — inbound routing rules: when a message matches content /
 * tone / channel conditions, automatically assign to a team or agent, add
 * a label, set priority, or resolve. Evaluated server-side after ingest
 * (services/automation.ts); tone uses the AI sentiment label when present,
 * otherwise a transparent keyword lexicon over the message body.
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, Dialog, DialogHeader, Layout, LayoutContent, TextArea, TextInput, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import './pages.css';

interface OfficeDay { enabled: boolean; open: string; close: string }
const DAY_ROWS: Array<{ key: string; label: string }> = [
  { key: '1', label: 'Monday' }, { key: '2', label: 'Tuesday' }, { key: '3', label: 'Wednesday' },
  { key: '4', label: 'Thursday' }, { key: '5', label: 'Friday' }, { key: '6', label: 'Saturday' }, { key: '0', label: 'Sunday' },
];
const DEFAULT_DAYS: Record<string, OfficeDay> = {
  '0': { enabled: false, open: '09:00', close: '18:00' },
  '1': { enabled: true, open: '09:00', close: '18:00' },
  '2': { enabled: true, open: '09:00', close: '18:00' },
  '3': { enabled: true, open: '09:00', close: '18:00' },
  '4': { enabled: true, open: '09:00', close: '18:00' },
  '5': { enabled: true, open: '09:00', close: '18:00' },
  '6': { enabled: false, open: '09:00', close: '18:00' },
};
const TIMEZONES = ['Africa/Lagos', 'UTC', 'Africa/Nairobi', 'Africa/Johannesburg', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Singapore', 'Australia/Sydney'];

interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  channel_id: string | null;
  channel_name?: string | null;
  conditions: { keywords?: string[]; tone?: string | null };
  actions: Array<Record<string, unknown>>;
  hits: number;
  last_matched_at: string | null;
}

export interface AutomationsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function AutomationsPage(_props: AutomationsPageProps) {
  const toast = useToast();
  const [rules, setRules] = useState<Rule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [channels, setChannels] = useState<Array<{ id: string; name: string; platform: string }>>([]);
  const [teams, setTeams] = useState<Array<{ id: string; name: string }>>([]);
  const [members, setMembers] = useState<Array<{ id: string; displayName: string }>>([]);
  const [labels, setLabels] = useState<Array<{ id: string; name: string }>>([]);
  // form
  const [fName, setFName] = useState('');
  const [fChannel, setFChannel] = useState('');
  const [fKeywords, setFKeywords] = useState('');
  const [fTone, setFTone] = useState('');
  const [fActionType, setFActionType] = useState('assign_team');
  const [fActionValue, setFActionValue] = useState('');
  const [fPriority, setFPriority] = useState('high');
  const [tz, setTz] = useState('Africa/Lagos');
  const [officeDays, setOfficeDays] = useState<Record<string, OfficeDay>>(DEFAULT_DAYS);
  const [hoursConfigured, setHoursConfigured] = useState(false);
  const [savingHours, setSavingHours] = useState(false);
  const [autoReplies, setAutoReplies] = useState<Record<string, { enabled: boolean; message: string }>>({});
  const [savingChannelId, setSavingChannelId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { rules: rows } = await api.listAutomations();
      setRules(rows ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load automations');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void (async () => {
      try {
        const [{ channels: chs }, deps, mem, lbl] = await Promise.all([
          api.listChannels(),
          api.listDepartments().catch(() => ({ departments: [] })),
          api.listTeamMembers().catch(() => ({ members: [] })),
          api.listLabels().catch(() => ({ labels: [] })),
        ]);
        setChannels((chs ?? []).map((c) => ({ id: c.id, name: c.name, platform: c.platform })));
        const ar: Record<string, { enabled: boolean; message: string }> = {};
        for (const c of chs ?? []) {
          const meta = (c.platformMetadata ?? {}) as Record<string, unknown>;
          const cfg = (meta.autoReply ?? {}) as { enabled?: unknown; message?: unknown };
          ar[c.id] = { enabled: cfg.enabled === true, message: typeof cfg.message === 'string' ? cfg.message : '' };
        }
        setAutoReplies(ar);
        setTeams(deps.departments.map((d) => ({ id: d.id, name: d.name })));
        setMembers(mem.members.map((m) => ({ id: m.id, displayName: m.displayName })));
        setLabels(lbl.labels.map((l) => ({ id: l.id, name: l.name })));
      } catch { /* selectors just stay empty */ }
    })();
    void (async () => {
      try {
        const s = await api.workspaceSettings();
        const oh = s.officeHours as { timezone?: string; days?: Record<string, OfficeDay> } | undefined;
        if (oh) {
          setHoursConfigured(true);
          setTz(oh.timezone || 'Africa/Lagos');
          setOfficeDays({ ...DEFAULT_DAYS, ...(oh.days ?? {}) });
        }
      } catch { /* defaults apply */ }
    })();
  }, [load]);

  const buildAction = (): Record<string, unknown> | null => {
    if (fActionType === 'assign_team') return fActionValue ? { type: 'assign_team', teamId: fActionValue } : null;
    if (fActionType === 'assign_user') return fActionValue ? { type: 'assign_user', userId: fActionValue } : null;
    if (fActionType === 'add_label') return fActionValue ? { type: 'add_label', labelId: fActionValue } : null;
    if (fActionType === 'set_priority') return { type: 'set_priority', priority: fPriority };
    if (fActionType === 'resolve') return { type: 'resolve' };
    return null;
  };

  const create = async () => {
    if (!fName.trim()) return;
    const action = buildAction();
    if (!action) {
      toast({ body: 'Pick a target for the routing action', type: 'error' });
      return;
    }
    setSaving(true);
    try {
      await api.createAutomation({
        name: fName.trim(),
        channelId: fChannel || null,
        conditions: {
          keywords: fKeywords.split(',').map((k) => k.trim()).filter(Boolean),
          tone: fTone || null,
        },
        actions: [action],
      });
      toast({ body: 'Automation rule created' });
      setCreateOpen(false);
      setFName(''); setFKeywords(''); setFTone(''); setFActionValue('');
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not create rule', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (rule: Rule) => {
    try {
      await api.updateAutomation(rule.id, { enabled: !rule.enabled });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Update failed', type: 'error' });
    }
  };

  const destroy = async (rule: Rule) => {
    try {
      await api.deleteAutomation(rule.id);
      toast({ body: 'Rule deleted' });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Delete failed', type: 'error' });
    }
  };

  const describe = (r: Rule): string => {
    const parts: string[] = [];
    if (r.channel_name) parts.push(`Channel: ${r.channel_name}`);
    const kws = r.conditions?.keywords ?? [];
    if (kws.length) parts.push(`Contains: ${kws.join(', ')}`);
    if (r.conditions?.tone) parts.push(`Tone: ${r.conditions.tone}`);
    if (!parts.length) parts.push('Every inbound message');
    const acts = (r.actions ?? []).map((a) => {
      if (a.type === 'assign_team') return `Assign team: ${teams.find((t) => t.id === a.teamId)?.name ?? 'team'}`;
      if (a.type === 'assign_user') return `Assign: ${members.find((m) => m.id === a.userId)?.displayName ?? 'agent'}`;
      if (a.type === 'add_label') return `Label: ${labels.find((l) => l.id === a.labelId)?.name ?? 'label'}`;
      if (a.type === 'set_priority') return `Priority: ${String(a.priority ?? '')}`;
      if (a.type === 'resolve') return 'Resolve';
      return String(a.type ?? '');
    }).join(' · ');
    return `${parts.join(' · ')} → ${acts}`;
  };

  const saveOfficeHours = async () => {
    setSavingHours(true);
    try {
      await api.updateWorkspaceSettings({ officeHours: { timezone: tz, days: officeDays } });
      setHoursConfigured(true);
      toast({ body: 'Office hours saved' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save office hours', type: 'error' });
    } finally {
      setSavingHours(false);
    }
  };

  const saveAutoReply = async (channelId: string) => {
    const cfg = autoReplies[channelId];
    if (!cfg) return;
    setSavingChannelId(channelId);
    try {
      await api.updateChannel(channelId, { autoReply: cfg });
      toast({ body: 'Auto-reply saved for channel' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save auto-reply', type: 'error' });
    } finally {
      setSavingChannelId(null);
    }
  };

  return (
    <div className="ccx-templates ccx-page">
      <div className="ccx-page__header" data-testid="ccx-automations-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Automations</h1>
          <p className="ccx-page__desc">Route incoming messages by content and tone — to a team, an agent, a label, or straight to resolved.</p>
        </div>
        <div className="ccx-page__actions">
          <Button label="New rule" variant="primary" onClick={() => setCreateOpen(true)} data-testid="automations-new" />
        </div>
      </div>

      <section className="ccx-wssettings__card" data-testid="automations-office-hours" style={{ marginBottom: 16 }}>
        <h2 className="ccx-templates__wa-title">Office hours</h2>
        <p className="ccx-channels__cred-desc">
          Messages arriving outside these hours get the channel auto-reply below. Auto-replies never count as agent replies —
          they don’t clear “Needs reply” or affect response-time reports.
        </p>
        <label className="ccx-templates__field">
          <span className="ccx-templates__field-label">Timezone</span>
          <select className="ccx-templates__wa-select" value={tz} onChange={(e) => setTz(e.target.value)} data-testid="office-hours-tz">
            {TIMEZONES.map((zone) => (<option key={zone} value={zone}>{zone}</option>))}
            {!TIMEZONES.includes(tz) && <option value={tz}>{tz}</option>}
          </select>
        </label>
        {DAY_ROWS.map(({ key, label }) => {
          const day = officeDays[key] ?? DEFAULT_DAYS[key];
          return (
            <div className="ccx-adminconsole__row" key={key}>
              <span className="ccx-adminconsole__row-label">
                <label>
                  <input
                    type="checkbox"
                    checked={day.enabled}
                    onChange={(e) => setOfficeDays((prev) => ({ ...prev, [key]: { ...day, enabled: e.target.checked } }))}
                    data-testid={`office-day-${key}`}
                  /> {label}
                </label>
              </span>
              <span className="ccx-adminconsole__row-value">
                <input type="time" value={day.open} disabled={!day.enabled} onChange={(e) => setOfficeDays((prev) => ({ ...prev, [key]: { ...day, open: e.target.value } }))} data-testid={`office-open-${key}`} />
                {' → '}
                <input type="time" value={day.close} disabled={!day.enabled} onChange={(e) => setOfficeDays((prev) => ({ ...prev, [key]: { ...day, close: e.target.value } }))} data-testid={`office-close-${key}`} />
                {!day.enabled && <span className="ccx-channels__cred-desc"> · Closed (auto-reply applies)</span>}
              </span>
            </div>
          );
        })}
        <div className="ccx-channels__cred-actions">
          <Button label={hoursConfigured ? 'Save office hours' : 'Enable office hours'} variant="primary" size="sm" isDisabled={savingHours} onClick={() => void saveOfficeHours()} data-testid="office-hours-save" />
        </div>

        <h3 className="ccx-templates__wa-title" style={{ marginTop: 18 }}>Auto-replies per channel (outside office hours)</h3>
        {channels.length === 0 && <div className="ccx-channels__state">No channels connected yet.</div>}
        {channels.map((c) => {
          const cfg = autoReplies[c.id] ?? { enabled: false, message: '' };
          return (
            <div className="ccx-adminconsole__row" key={c.id} data-testid={`autoreply-row-${c.id}`}>
              <span className="ccx-adminconsole__row-label">{c.name} <span className="ccx-channels__cred-desc">({c.platform})</span></span>
              <span className="ccx-adminconsole__row-value">
                <label>
                  <input
                    type="checkbox"
                    checked={cfg.enabled}
                    onChange={(e) => setAutoReplies((prev) => ({ ...prev, [c.id]: { ...cfg, enabled: e.target.checked } }))}
                    data-testid={`autoreply-enabled-${c.id}`}
                  /> Enabled
                </label>
                <TextArea label="" value={cfg.message} onChange={(v) => setAutoReplies((prev) => ({ ...prev, [c.id]: { ...cfg, message: v } }))} placeholder="e.g. Thanks for messaging us — we are offline now and will reply when we open." rows={2} data-testid={`autoreply-message-${c.id}`} />
                <Button label="Save auto-reply" variant="ghost" size="sm" isDisabled={savingChannelId === c.id} onClick={() => void saveAutoReply(c.id)} data-testid={`autoreply-save-${c.id}`} />
              </span>
            </div>
          );
        })}
      </section>

      {loading ? (
        <div className="ccx-channels__state" data-testid="automations-loading">Loading automations…</div>
      ) : error ? (
        <div className="ccx-channels__state ccx-channels__state--error" data-testid="automations-error">
          {error}
          <Button label="Retry" variant="ghost" onClick={() => void load()} />
        </div>
      ) : rules.length === 0 ? (
        <div className="ccx-channels__state" data-testid="automations-empty">
          No automation rules yet — e.g. route angry “refund” messages to the Support team at high priority.
        </div>
      ) : (
        <div className="ccx-templates__list" data-testid="automations-list">
          {rules.map((r) => (
            <div className="ccx-templates__row" key={r.id} data-testid={`automation-row-${r.id}`}>
              <div className="ccx-templates__row-main">
                <div className="ccx-templates__wa-rowhead">
                  <span className="ccx-templates__name">{r.name}</span>
                  <span className={`ccx-templates__wa-status ccx-templates__wa-status--${r.enabled ? 'approved' : 'pending'}`}>{r.enabled ? 'Enabled' : 'Disabled'}</span>
                  <span className="ccx-channels__cred-desc" data-testid={`automation-hits-${r.id}`}>{r.hits} hits{r.last_matched_at ? ` · last ${new Date(r.last_matched_at).toLocaleDateString()}` : ''}</span>
                </div>
                <span className="ccx-templates__body-preview">{describe(r)}</span>
              </div>
              <span className="ccx-templates__row-actions">
                <Button label={r.enabled ? 'Disable' : 'Enable'} variant="ghost" size="sm" onClick={() => void toggleEnabled(r)} data-testid={`automation-toggle-${r.id}`} />
                <Button label="Delete" variant="ghost" size="sm" onClick={() => void destroy(r)} data-testid={`automation-delete-${r.id}`} />
              </span>
            </div>
          ))}
        </div>
      )}

      <Dialog isOpen={createOpen} onOpenChange={setCreateOpen} width={560}>
        <Layout
          header={<DialogHeader title="New automation rule" onOpenChange={() => setCreateOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <TextInput autoComplete="off" label="Rule name" value={fName} onChange={setFName} placeholder="e.g. Angry billing messages → Support" data-testid="automation-name" />
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Channel (blank = all)</span>
                  <select className="ccx-templates__wa-select" value={fChannel} onChange={(e) => setFChannel(e.target.value)} data-testid="automation-channel">
                    <option value="">All channels</option>
                    {channels.map((c) => (<option key={c.id} value={c.id}>{c.name} ({c.platform})</option>))}
                  </select>
                </label>
                <TextInput autoComplete="off" label="Keywords (comma-separated, any match)" value={fKeywords} onChange={setFKeywords} placeholder="refund, broken, cancel…" data-testid="automation-keywords" />
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Tone</span>
                  <select className="ccx-templates__wa-select" value={fTone} onChange={(e) => setFTone(e.target.value)} data-testid="automation-tone">
                    <option value="">Any tone</option>
                    <option value="negative">Negative (complaints)</option>
                    <option value="positive">Positive (praise)</option>
                    <option value="neutral">Neutral</option>
                  </select>
                </label>
                <p className="ccx-channels__cred-desc">Tone uses the AI sentiment label when available, otherwise a keyword lexicon over the message text.</p>
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Then</span>
                  <select className="ccx-templates__wa-select" value={fActionType} onChange={(e) => { setFActionType(e.target.value); setFActionValue(''); }} data-testid="automation-action-type">
                    <option value="assign_team">Assign to team (department)</option>
                    <option value="assign_user">Assign to agent</option>
                    <option value="add_label">Add label</option>
                    <option value="set_priority">Set priority</option>
                    <option value="resolve">Resolve conversation</option>
                  </select>
                </label>
                {fActionType === 'assign_team' && (
                  <label className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Team</span>
                    <select className="ccx-templates__wa-select" value={fActionValue} onChange={(e) => setFActionValue(e.target.value)} data-testid="automation-action-value">
                      <option value="">Select a team…</option>
                      {teams.map((t) => (<option key={t.id} value={t.id}>{t.name}</option>))}
                    </select>
                  </label>
                )}
                {fActionType === 'assign_user' && (
                  <label className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Agent</span>
                    <select className="ccx-templates__wa-select" value={fActionValue} onChange={(e) => setFActionValue(e.target.value)} data-testid="automation-action-value">
                      <option value="">Select an agent…</option>
                      {members.map((m) => (<option key={m.id} value={m.id}>{m.displayName}</option>))}
                    </select>
                  </label>
                )}
                {fActionType === 'add_label' && (
                  <label className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Label</span>
                    <select className="ccx-templates__wa-select" value={fActionValue} onChange={(e) => setFActionValue(e.target.value)} data-testid="automation-action-value">
                      <option value="">Select a label…</option>
                      {labels.map((l) => (<option key={l.id} value={l.id}>{l.name}</option>))}
                    </select>
                  </label>
                )}
                {fActionType === 'set_priority' && (
                  <label className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Priority</span>
                    <select className="ccx-templates__wa-select" value={fPriority} onChange={(e) => setFPriority(e.target.value)} data-testid="automation-action-value">
                      <option value="low">Low</option>
                      <option value="normal">Medium</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </label>
                )}
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setCreateOpen(false)} />
                  <Button label="Create rule" variant="primary" isDisabled={saving} onClick={() => void create()} data-testid="automation-create" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>
    </div>
  );
}
