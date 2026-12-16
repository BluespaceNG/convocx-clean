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

interface AutomationClause {
  type: 'keyword' | 'tone' | 'channel';
  operator?: 'contains' | 'not_contains' | 'is' | 'is_not';
  value?: string;
}
interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  channel_id: string | null;
  channel_name?: string | null;
  conditions: { keywords?: string[]; tone?: string | null; match?: 'all' | 'any'; clauses?: AutomationClause[] };
  actions: Array<Record<string, unknown>>;
  hits: number;
  last_matched_at: string | null;
}
interface ActionDraft {
  type: string;
  value: string;
  priority: string;
}
const EMPTY_ACTION: ActionDraft = { type: 'assign_team', value: '', priority: 'high' };
const EMPTY_CLAUSE: AutomationClause = { type: 'keyword', operator: 'contains', value: '' };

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
  const [fMatch, setFMatch] = useState<'all' | 'any'>('all');
  const [fClauses, setFClauses] = useState<AutomationClause[]>([{ ...EMPTY_CLAUSE }]);
  const [fActions, setFActions] = useState<ActionDraft[]>([{ ...EMPTY_ACTION }]);
  const [tz, setTz] = useState('Africa/Lagos');
  const [officeDays, setOfficeDays] = useState<Record<string, OfficeDay>>(DEFAULT_DAYS);
  const [hoursConfigured, setHoursConfigured] = useState(false);
  const [savingHours, setSavingHours] = useState(false);
  const [autoReplies, setAutoReplies] = useState<Record<string, { mode: 'default' | 'custom' | 'disabled'; message: string }>>({});
  const [savingChannelId, setSavingChannelId] = useState<string | null>(null);
  const [globalReply, setGlobalReply] = useState<{ enabled: boolean; message: string }>({ enabled: false, message: '' });
  const [savingGlobalReply, setSavingGlobalReply] = useState(false);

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
        const ar: Record<string, { mode: 'default' | 'custom' | 'disabled'; message: string }> = {};
        for (const c of chs ?? []) {
          const meta = (c.platformMetadata ?? {}) as Record<string, unknown>;
          const cfg = (meta.autoReply ?? {}) as { mode?: unknown; enabled?: unknown; message?: unknown };
          const message = typeof cfg.message === 'string' ? cfg.message : '';
          // New shape: { mode }. Legacy { enabled: true, message } → custom.
          const mode: 'default' | 'custom' | 'disabled' =
            cfg.mode === 'custom' || cfg.mode === 'disabled' || cfg.mode === 'default'
              ? cfg.mode
              : cfg.enabled === true && message.trim() ? 'custom' : 'default';
          ar[c.id] = { mode, message };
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
        const gr = s.outOfHoursReply as { enabled?: unknown; message?: unknown } | undefined;
        if (gr) setGlobalReply({ enabled: gr.enabled === true, message: typeof gr.message === 'string' ? gr.message : '' });
      } catch { /* defaults apply */ }
    })();
  }, [load]);

  const buildAction = (a: ActionDraft): Record<string, unknown> | null => {
    if (a.type === 'assign_team') return a.value ? { type: 'assign_team', teamId: a.value } : null;
    if (a.type === 'assign_user') return a.value ? { type: 'assign_user', userId: a.value } : null;
    if (a.type === 'add_label') return a.value ? { type: 'add_label', labelId: a.value } : null;
    if (a.type === 'set_priority') return { type: 'set_priority', priority: a.priority };
    if (a.type === 'resolve') return { type: 'resolve' };
    return null;
  };

  const clauseDefaultOperator = (type: string): AutomationClause['operator'] =>
    type === 'keyword' ? 'contains' : type === 'tone' || type === 'channel' ? 'is' : undefined;

  const create = async () => {
    if (!fName.trim()) return;
    const actions = fActions.map(buildAction).filter((a): a is Record<string, unknown> => a !== null);
    if (actions.length === 0) {
      toast({ body: 'Configure at least one valid action step', type: 'error' });
      return;
    }
    const clauses = fClauses
      .filter((c) => c.type === 'tone' ? Boolean(c.value) : Boolean((c.value ?? '').trim()))
      .map((c) => ({ type: c.type, operator: c.operator ?? clauseDefaultOperator(c.type), value: (c.value ?? '').trim() }));
    if (clauses.length === 0) {
      toast({ body: 'Add at least one condition (keyword, tone or channel)', type: 'error' });
      return;
    }
    setSaving(true);
    try {
      await api.createAutomation({
        name: fName.trim(),
        channelId: fChannel || null,
        conditions: { match: fMatch, clauses },
        actions,
      });
      toast({ body: `Automation rule created — ${fMatch === 'all' ? 'ALL' : 'ANY'} of ${clauses.length} condition(s), ${actions.length} action step(s)` });
      setCreateOpen(false);
      setFName(''); setFClauses([{ ...EMPTY_CLAUSE }]); setFActions([{ ...EMPTY_ACTION }]); setFMatch('all');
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
    const clauses = r.conditions?.clauses ?? [];
    if (clauses.length) {
      const joiner = r.conditions?.match === 'any' ? ' OR ' : ' AND ';
      const rendered = clauses.map((c) => {
        const val = c.value ?? '';
        if (c.type === 'keyword') return `${c.operator === 'not_contains' ? 'Not contains' : 'Contains'}: ${val}`;
        if (c.type === 'tone') return `${c.operator === 'is_not' ? 'Tone not' : 'Tone'}: ${val}`;
        if (c.type === 'channel') return `${c.operator === 'is_not' ? 'Channel not' : 'Channel'}: ${channels.find((ch) => ch.id === val)?.name ?? val}`;
        return `${c.type}: ${val}`;
      });
      parts.push(`(${rendered.join(joiner)})`);
    } else {
      const kws = r.conditions?.keywords ?? [];
      if (kws.length) parts.push(`Contains: ${kws.join(', ')}`);
      if (r.conditions?.tone) parts.push(`Tone: ${r.conditions.tone}`);
    }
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
      await api.updateChannel(channelId, {
        autoReply: { mode: cfg.mode, message: cfg.message, enabled: cfg.mode === 'custom' },
      });
      toast({ body: cfg.mode === 'default' ? 'Channel uses the workspace default' : cfg.mode === 'disabled' ? 'Auto-reply disabled for this channel' : 'Channel-specific auto-reply saved' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save auto-reply', type: 'error' });
    } finally {
      setSavingChannelId(null);
    }
  };

  const saveGlobalReply = async () => {
    setSavingGlobalReply(true);
    try {
      await api.updateWorkspaceSettings({ outOfHoursReply: globalReply });
      toast({ body: 'Out-of-hours auto-reply saved — applies to all channels unless a channel exception is set' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save auto-reply', type: 'error' });
    } finally {
      setSavingGlobalReply(false);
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
          Messages arriving outside these hours get the shared workspace auto-reply below (with optional per-channel exceptions). Auto-replies never count as agent replies —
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

        <h3 className="ccx-templates__wa-title" style={{ marginTop: 18 }}>Out-of-hours auto-reply (all channels)</h3>
        <p className="ccx-channels__cred-desc">
          One shared reply for every channel when messages arrive outside office hours. Set a channel exception below
          to customise it or turn it off for a specific channel.
        </p>
        <div className="ccx-adminconsole__row" data-testid="autoreply-global">
          <span className="ccx-adminconsole__row-label">Enabled</span>
          <span className="ccx-adminconsole__row-value">
            <label>
              <input
                type="checkbox"
                checked={globalReply.enabled}
                onChange={(e) => setGlobalReply((prev) => ({ ...prev, enabled: e.target.checked }))}
                data-testid="autoreply-global-enabled"
              /> Send this reply outside office hours
            </label>
          </span>
        </div>
        <TextArea
          label="Workspace out-of-hours message"
          value={globalReply.message}
          onChange={(v) => setGlobalReply((prev) => ({ ...prev, message: v }))}
          placeholder="e.g. Thanks for messaging us — we are offline now and will reply when we open."
          rows={2}
          data-testid="autoreply-global-message"
        />
        <div className="ccx-channels__cred-actions">
          <Button label="Save workspace auto-reply" variant="primary" size="sm" isDisabled={savingGlobalReply} onClick={() => void saveGlobalReply()} data-testid="autoreply-global-save" />
        </div>

        <h3 className="ccx-templates__wa-title" style={{ marginTop: 18 }}>Channel exceptions (optional)</h3>
        <p className="ccx-channels__cred-desc">By default every channel uses the workspace message above. Choose a channel to override it or turn off its auto-reply.</p>
        {channels.length === 0 && <div className="ccx-channels__state">No channels connected yet.</div>}
        {channels.map((c) => {
          const cfg = autoReplies[c.id] ?? { mode: 'default', message: '' };
          return (
            <div className="ccx-adminconsole__row" key={c.id} data-testid={`autoreply-row-${c.id}`}>
              <span className="ccx-adminconsole__row-label">{c.name} <span className="ccx-channels__cred-desc">({c.platform})</span></span>
              <span className="ccx-adminconsole__row-value">
                <select
                  className="ccx-templates__wa-select"
                  value={cfg.mode}
                  onChange={(e) => setAutoReplies((prev) => ({ ...prev, [c.id]: { ...cfg, mode: e.target.value as 'default' | 'custom' | 'disabled' } }))}
                  data-testid={`autoreply-mode-${c.id}`}
                >
                  <option value="default">Use workspace default</option>
                  <option value="custom">Custom message for this channel</option>
                  <option value="disabled">No auto-reply on this channel</option>
                </select>
                {cfg.mode === 'custom' && (
                  <TextArea label="" value={cfg.message} onChange={(v) => setAutoReplies((prev) => ({ ...prev, [c.id]: { ...cfg, message: v } }))} placeholder="e.g. Channel-specific out-of-hours reply…" rows={2} data-testid={`autoreply-message-${c.id}`} />
                )}
                <Button label="Save exception" variant="ghost" size="sm" isDisabled={savingChannelId === c.id} onClick={() => void saveAutoReply(c.id)} data-testid={`autoreply-save-${c.id}`} />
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
                <div data-testid="automation-conditions">
                  <div className="ccx-templates__editor-row">
                    <label className="ccx-templates__field">
                      <span className="ccx-templates__field-label">Match conditions</span>
                      <select className="ccx-templates__wa-select" value={fMatch} onChange={(e) => setFMatch(e.target.value === 'any' ? 'any' : 'all')} data-testid="automation-match-mode">
                        <option value="all">ALL conditions (AND)</option>
                        <option value="any">ANY condition (OR)</option>
                      </select>
                    </label>
                  </div>
                  {fClauses.map((clause, idx) => (
                    <div className="ccx-templates__editor-row" key={idx} data-testid={`automation-clause-${idx}`}>
                      <label className="ccx-templates__field">
                        <span className="ccx-templates__field-label">Condition {idx + 1} type</span>
                        <select
                          className="ccx-templates__wa-select"
                          value={clause.type}
                          onChange={(e) => {
                            const type = e.target.value as AutomationClause['type'];
                            setFClauses((prev) => prev.map((c, i) => (i === idx ? { type, operator: clauseDefaultOperator(type), value: '' } : c)));
                          }}
                          data-testid={`automation-clause-type-${idx}`}
                        >
                          <option value="keyword">Message keyword</option>
                          <option value="tone">Tone</option>
                          <option value="channel">Channel</option>
                        </select>
                      </label>
                      <label className="ccx-templates__field">
                        <span className="ccx-templates__field-label">Operator</span>
                        <select
                          className="ccx-templates__wa-select"
                          value={clause.operator ?? clauseDefaultOperator(clause.type)}
                          onChange={(e) => setFClauses((prev) => prev.map((c, i) => (i === idx ? { ...c, operator: e.target.value as AutomationClause['operator'] } : c)))}
                          data-testid={`automation-clause-op-${idx}`}
                        >
                          {clause.type === 'keyword' && <><option value="contains">contains</option><option value="not_contains">does not contain</option></>}
                          {(clause.type === 'tone' || clause.type === 'channel') && <><option value="is">is</option><option value="is_not">is not</option></>}
                        </select>
                      </label>
                      <label className="ccx-templates__field">
                        <span className="ccx-templates__field-label">Value</span>
                        {clause.type === 'keyword' ? (
                          <TextInput autoComplete="off" label="" value={clause.value ?? ''} onChange={(v) => setFClauses((prev) => prev.map((c, i) => (i === idx ? { ...c, value: v } : c)))} placeholder="refund, broken…" data-testid={`automation-clause-value-${idx}`} />
                        ) : clause.type === 'tone' ? (
                          <select className="ccx-templates__wa-select" value={clause.value ?? ''} onChange={(e) => setFClauses((prev) => prev.map((c, i) => (i === idx ? { ...c, value: e.target.value } : c)))} data-testid={`automation-clause-value-${idx}`}>
                            <option value="">Select tone…</option>
                            <option value="negative">Negative (complaints)</option>
                            <option value="positive">Positive (praise)</option>
                            <option value="neutral">Neutral</option>
                          </select>
                        ) : (
                          <select className="ccx-templates__wa-select" value={clause.value ?? ''} onChange={(e) => setFClauses((prev) => prev.map((c, i) => (i === idx ? { ...c, value: e.target.value } : c)))} data-testid={`automation-clause-value-${idx}`}>
                            <option value="">Select channel…</option>
                            {channels.map((c) => (<option key={c.id} value={c.id}>{c.name} ({c.platform})</option>))}
                          </select>
                        )}
                      </label>
                      {fClauses.length > 1 && (
                        <Button label="Remove" variant="ghost" size="sm" onClick={() => setFClauses((prev) => prev.filter((_, i) => i !== idx))} data-testid={`automation-clause-remove-${idx}`} />
                      )}
                    </div>
                  ))}
                  <Button label="Add condition" variant="ghost" size="sm" onClick={() => setFClauses((prev) => [...prev, { ...EMPTY_CLAUSE }])} data-testid="automation-add-clause" />
                  <p className="ccx-channels__cred-desc">Tone uses the AI sentiment label when available, otherwise a keyword lexicon over the message text. Combine AND/OR for multi-step routing.</p>
                </div>
                <div data-testid="automation-actions">
                  <span className="ccx-templates__field-label">Actions (run in order)</span>
                  {fActions.map((action, idx) => (
                    <div key={idx} data-testid={`automation-action-${idx}`} style={{ border: '1px solid var(--color-border-default, #e5e7eb)', borderRadius: 8, padding: 8, marginBottom: 8 }}>
                      <div className="ccx-templates__editor-row">
                        <label className="ccx-templates__field">
                          <span className="ccx-templates__field-label">Step {idx + 1}</span>
                          <select
                            className="ccx-templates__wa-select"
                            value={action.type}
                            onChange={(e) => setFActions((prev) => prev.map((a, i) => (i === idx ? { ...EMPTY_ACTION, type: e.target.value } : a)))}
                            data-testid={idx === 0 ? 'automation-action-type' : `automation-action-type-${idx}`}
                          >
                            <option value="assign_team">Assign to team (department)</option>
                            <option value="assign_user">Assign to agent</option>
                            <option value="add_label">Add label</option>
                            <option value="set_priority">Set priority</option>
                            <option value="resolve">Resolve conversation</option>
                          </select>
                        </label>
                        {action.type === 'assign_team' && (
                          <select className="ccx-templates__wa-select" value={action.value} onChange={(e) => setFActions((prev) => prev.map((a, i) => (i === idx ? { ...a, value: e.target.value } : a)))} data-testid={idx === 0 ? 'automation-action-value' : `automation-action-value-${idx}`}>
                            <option value="">Select a team…</option>
                            {teams.map((t) => (<option key={t.id} value={t.id}>{t.name}</option>))}
                          </select>
                        )}
                        {action.type === 'assign_user' && (
                          <select className="ccx-templates__wa-select" value={action.value} onChange={(e) => setFActions((prev) => prev.map((a, i) => (i === idx ? { ...a, value: e.target.value } : a)))} data-testid={idx === 0 ? 'automation-action-value' : `automation-action-value-${idx}`}>
                            <option value="">Select an agent…</option>
                            {members.map((m) => (<option key={m.id} value={m.id}>{m.displayName}</option>))}
                          </select>
                        )}
                        {action.type === 'add_label' && (
                          <select className="ccx-templates__wa-select" value={action.value} onChange={(e) => setFActions((prev) => prev.map((a, i) => (i === idx ? { ...a, value: e.target.value } : a)))} data-testid={idx === 0 ? 'automation-action-value' : `automation-action-value-${idx}`}>
                            <option value="">Select a label…</option>
                            {labels.map((l) => (<option key={l.id} value={l.id}>{l.name}</option>))}
                          </select>
                        )}
                        {action.type === 'set_priority' && (
                          <select className="ccx-templates__wa-select" value={action.priority} onChange={(e) => setFActions((prev) => prev.map((a, i) => (i === idx ? { ...a, priority: e.target.value } : a)))} data-testid={idx === 0 ? 'automation-action-value' : `automation-action-value-${idx}`}>
                            <option value="low">Low</option>
                            <option value="normal">Medium</option>
                            <option value="high">High</option>
                            <option value="urgent">Urgent</option>
                          </select>
                        )}
                        {fActions.length > 1 && (
                          <Button label="Remove step" variant="ghost" size="sm" onClick={() => setFActions((prev) => prev.filter((_, i) => i !== idx))} data-testid={`automation-action-remove-${idx}`} />
                        )}
                      </div>
                    </div>
                  ))}
                  <Button label="Add action step" variant="ghost" size="sm" onClick={() => setFActions((prev) => [...prev, { ...EMPTY_ACTION }])} data-testid="automation-add-action" />
                </div>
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
