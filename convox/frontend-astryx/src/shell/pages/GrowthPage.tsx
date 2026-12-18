/**
 * Growth — approval-first AI outbound agent (Phase 1).
 *
 * Home dashboard, leads review/approval with editable 3-email sequences,
 * website qualification reasons, and mailbox sending + reply hand-off to the
 * unified Inbox. Reuses Contacts/CRM for lead records and existing email
 * channels for delivery — no duplicate CRM or inbox.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DialogHeader,
  Layout,
  LayoutContent,
  TextArea,
  TextInput,
  useToast,
} from '@astryxdesign/core';
import { api } from '../../inbox/api';
import { useAuth } from '../../inbox/auth';
import { parseOutreachInput, OUTREACH_CSV_TEMPLATE } from '../../inbox/csv';
import type {
  OutreachActivity,
  OutreachCampaign,
  OutreachDraft,
  OutreachLead,
  OutreachOverview,
} from '../../inbox/types';
import { PageHeader } from '../ui';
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

const SparklesIcon = () => stroke(<><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" /><path d="M19 15l.9 2.4L22 18.3l-2.1.9L19 21l-.9-1.8-2.1-.9 2.1-.9L19 15z" /></>);
const ArrowIcon = () => stroke(<path d="M4.5 12h15m0 0l-5.25-5.25M19.5 12l-5.25 5.25" />, 16);
const SearchIcon = () => stroke(<path d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />, 16);

const STATUS_LABELS: Record<string, string> = {
  new: 'Queued',
  researching: 'Researching',
  qualified: 'Needs review',
  rejected: 'Not a fit',
  approved: 'Approved',
  contacted: 'Contacted',
  replied: 'Replied',
  unsubscribed: 'Unsubscribed',
};

function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status.replace(/_/g, ' ');
}

function statusTone(status: string): string {
  if (status === 'qualified') return 'warn';
  if (status === 'approved') return 'primary';
  if (status === 'contacted') return 'info';
  if (status === 'replied') return 'good';
  if (status === 'rejected' || status === 'unsubscribed') return 'muted';
  return 'neutral';
}

function timeAgo(iso?: string | null): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const diff = Math.max(0, Date.now() - t);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 7) return `${d}d ago`;
  return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function StatusPill({ status, hot }: { status: string; hot?: boolean }) {
  return (
    <span className="ccx-growth__pills">
      <span className={`ccx-growth__pill ccx-growth__pill--${statusTone(status)}`} data-testid="growth-status-pill">
        {statusLabel(status)}
      </span>
      {hot && <span className="ccx-growth__pill ccx-growth__pill--hot">Hot</span>}
    </span>
  );
}

export interface GrowthPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

type GrowthTab = 'home' | 'leads' | 'campaigns';

const LEAD_FILTERS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'needs_review', label: 'Needs review' },
  { value: 'approved', label: 'Approved' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'replied', label: 'Replied' },
  { value: 'rejected', label: 'Rejected' },
];

export function GrowthPage(_props: GrowthPageProps) {
  const toast = useToast();
  const { user } = useAuth();
  const [tab, setTab] = useState<GrowthTab>('home');
  const [overview, setOverview] = useState<OutreachOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [leads, setLeads] = useState<OutreachLead[]>([]);
  const [leadsLoading, setLeadsLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [campaignFilter, setCampaignFilter] = useState('');
  const [search, setSearch] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ lead: OutreachLead; drafts: OutreachDraft[]; activities: OutreachActivity[] } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [activeStep, setActiveStep] = useState(1);
  const [draftEdits, setDraftEdits] = useState<Record<string, { subject: string; body: string }>>({});
  const [editContact, setEditContact] = useState({ name: '', title: '', email: '', company: '' });
  const [mailboxId, setMailboxId] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importName, setImportName] = useState('');
  const [importText, setImportText] = useState('');
  const [importChannel, setImportChannel] = useState('');
  const [importing, setImporting] = useState(false);
  const importFileRef = useRef<HTMLInputElement | null>(null);

  const loadOverview = useCallback(async () => {
    const data = await api.getOutreachOverview();
    setOverview(data);
    setMailboxId((prev) => {
      if (prev && data.mailboxes.some((m) => m.id === prev && m.connected)) return prev;
      return data.mailboxes.find((m) => m.connected)?.id ?? '';
    });
    return data;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadOverview()
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load Growth'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [loadOverview]);

  useEffect(() => {
    if (tab !== 'leads') return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLeadsLoading(true);
      api.listOutreachLeads({
        status: statusFilter === 'all' ? undefined : statusFilter,
        campaign_id: campaignFilter || undefined,
        search: search.trim() || undefined,
      }).then((res) => {
        if (!cancelled) setLeads(res.leads ?? []);
      }).catch((err: unknown) => {
        if (!cancelled) toast({ body: err instanceof Error ? err.message : 'Failed to load leads', type: 'error' });
      }).finally(() => { if (!cancelled) setLeadsLoading(false); });
    }, search ? 250 : 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, statusFilter, campaignFilter, search, refreshTick]);

  const refreshAfterAction = useCallback(async (leadId?: string | null) => {
    await loadOverview().catch(() => undefined);
    setRefreshTick((t) => t + 1);
    if (leadId) await loadDetail(leadId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadOverview]);

  const openLeadDetail = useCallback(async (leadId: string) => {
    setSelectedLeadId(leadId);
    setDetailLoading(true);
    try {
      const res = await api.getOutreachLead(leadId);
      setDetail(res);
      setDraftEdits(Object.fromEntries(res.drafts.map((d) => [d.id, { subject: d.subject, body: d.body }])));
      setActiveStep(res.drafts[0]?.step ?? 1);
      setEditContact({
        name: res.lead.contact_name ?? '',
        title: res.lead.contact_title ?? '',
        email: res.lead.contact_email ?? '',
        company: res.lead.company_name ?? '',
      });
      const mbs = overview?.mailboxes ?? [];
      if (!mailboxId) {
        const usable = mbs.find((m) => m.connected);
        if (usable) setMailboxId(usable.id);
      }
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Failed to load lead', type: 'error' });
    } finally {
      setDetailLoading(false);
    }
  }, [overview?.mailboxes, mailboxId, toast]);

  async function loadDetail(leadId: string) {
    setDetailLoading(true);
    try {
      const res = await api.getOutreachLead(leadId);
      setDetail(res);
      setDraftEdits(Object.fromEntries(res.drafts.map((d) => [d.id, { subject: d.subject, body: d.body }])));
      setActiveStep((prev) => (res.drafts.some((d) => d.step === prev) ? prev : (res.drafts[0]?.step ?? 1)));
      setEditContact({
        name: res.lead.contact_name ?? '',
        title: res.lead.contact_title ?? '',
        email: res.lead.contact_email ?? '',
        company: res.lead.company_name ?? '',
      });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Failed to refresh lead', type: 'error' });
    } finally {
      setDetailLoading(false);
    }
  }

  const firstName = (user?.displayName || user?.email || 'there').trim().split(/\s+/)[0];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const metrics = overview?.metrics;
  const mailboxes = overview?.mailboxes ?? [];
  const connectedMailbox = mailboxes.find((m) => m.connected) ?? null;
  const campaigns = overview?.campaigns ?? [];
  const reviewLeads = overview?.review_leads ?? [];
  const recentReplies = overview?.recent_replies ?? [];
  const recentActivity = overview?.recent_activity ?? [];

  const openImport = () => {
    setImportName(`Outreach ${new Date().toISOString().slice(0, 10)}`);
    setImportText('');
    setImportChannel(connectedMailbox?.id ?? '');
    setImportOpen(true);
  };

  const parsedImportRows = useMemo(() => parseOutreachInput(importText), [importText]);

  const loadImportFile = async (file: File) => {
    try {
      const text = await file.text();
      setImportText(text);
      if (!importName.trim()) setImportName(file.name.replace(/\.[^.]+$/, ''));
      const parsed = parseOutreachInput(text);
      toast({ body: parsed.length > 0 ? `${parsed.length} lead${parsed.length === 1 ? '' : 's'} ready to import` : 'No usable rows found — check the CSV columns', type: parsed.length > 0 ? 'info' : 'error' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not read that file', type: 'error' });
    }
  };

  const submitImport = async () => {
    if (parsedImportRows.length === 0) {
      toast({ body: 'Paste a domain list or upload a CSV with at least one lead', type: 'error' });
      return;
    }
    setImporting(true);
    try {
      const res = await api.importOutreach({
        campaignName: importName.trim() || undefined,
        channelId: importChannel || null,
        rows: parsedImportRows,
      });
      let runSummary = '';
      try {
        const run = await api.runOutreachCampaign(res.campaign.id);
        runSummary = run.processed > 0
          ? ` · ${run.qualified} qualified${run.rejected ? `, ${run.rejected} not a fit` : ''}${run.failed ? `, ${run.failed} failed` : ''}${run.remaining ? ` · ${run.remaining} still queued` : ''}`
          : '';
      } catch (err: unknown) {
        runSummary = ` · research failed: ${err instanceof Error ? err.message : 'unknown error'}`;
      }
      toast({
        body: `Imported ${res.imported} lead${res.imported === 1 ? '' : 's'}${res.skipped ? ` · ${res.skipped} skipped` : ''}${runSummary}`,
        type: runSummary.includes('failed') ? 'error' : 'info',
      });
      setImportOpen(false);
      setImportText('');
      setImportName('');
      await loadOverview().catch(() => undefined);
      setCampaignFilter(res.campaign.id);
      setStatusFilter('all');
      setTab('leads');
      setRefreshTick((t) => t + 1);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Import failed', type: 'error' });
    } finally {
      setImporting(false);
    }
  };

  const approveLead = async (leadId: string) => {
    setBusy(`approve-${leadId}`);
    try {
      await api.approveOutreachLead(leadId);
      toast({ body: 'Lead approved — sequence drafts are ready to send' });
      await refreshAfterAction(selectedLeadId === leadId ? leadId : undefined);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not approve lead', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const bulkApprove = async () => {
    const ids = leads.filter((l) => l.status === 'qualified').map((l) => l.id);
    if (ids.length === 0) return;
    setBusy('bulk-approve');
    try {
      const res = await api.bulkApproveOutreach(ids);
      toast({ body: `Approved ${res.approved} lead${res.approved === 1 ? '' : 's'} — drafts ready to send` });
      await refreshAfterAction();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Bulk approve failed', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const rejectLead = async (leadId: string) => {
    setBusy(`reject-${leadId}`);
    try {
      await api.rejectOutreachLead(leadId);
      toast({ body: 'Lead dismissed' });
      await refreshAfterAction(selectedLeadId === leadId ? leadId : undefined);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not update lead', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const unsubscribeLead = async (leadId: string) => {
    setBusy(`unsub-${leadId}`);
    try {
      await api.unsubscribeOutreachLead(leadId);
      toast({ body: 'Lead marked unsubscribed — no more sequence emails' });
      await refreshAfterAction(selectedLeadId === leadId ? leadId : undefined);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not update lead', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const runCampaign = async (campaign: OutreachCampaign) => {
    setBusy(`run-${campaign.id}`);
    try {
      const res = await api.runOutreachCampaign(campaign.id);
      toast({
        body: res.processed > 0
          ? `Agent processed ${res.processed} lead${res.processed === 1 ? '' : 's'}: ${res.qualified} qualified${res.rejected ? `, ${res.rejected} not a fit` : ''}${res.failed ? `, ${res.failed} failed` : ''}${res.remaining ? ` · ${res.remaining} queued` : ''}`
          : (res.message ?? 'No new leads to research'),
        type: res.failed ? 'error' : 'info',
      });
      await refreshAfterAction();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Agent run failed', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const saveContact = async () => {
    if (!detail) return;
    setBusy('save-contact');
    try {
      await api.updateOutreachLead(detail.lead.id, {
        companyName: editContact.company.trim() || detail.lead.company_name,
        contactName: editContact.name.trim() || null,
        contactTitle: editContact.title.trim() || null,
        contactEmail: editContact.email.trim() || null,
      });
      toast({ body: 'Lead details saved' });
      await refreshAfterAction(detail.lead.id);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save lead', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const activeDraft = detail?.drafts.find((d) => d.step === activeStep) ?? detail?.drafts[0] ?? null;
  const activeEdit = activeDraft ? (draftEdits[activeDraft.id] ?? { subject: activeDraft.subject, body: activeDraft.body }) : { subject: '', body: '' };

  const saveDraft = async (draft: OutreachDraft) => {
    if (!detail) return;
    const edit = draftEdits[draft.id];
    if (!edit || !edit.subject.trim() || !edit.body.trim()) {
      toast({ body: 'Draft needs a subject and body', type: 'error' });
      return;
    }
    setBusy(`save-draft-${draft.id}`);
    try {
      await api.updateOutreachDraft(draft.id, { subject: edit.subject.trim(), body: edit.body.trim() });
      toast({ body: 'Draft saved' });
      await loadDetail(detail.lead.id);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save draft', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const sendDraft = async (draft: OutreachDraft) => {
    if (!detail) return;
    if (!mailboxId) {
      toast({ body: 'Connect an email mailbox in Channels before sending', type: 'error' });
      return;
    }
    setBusy(`send-draft-${draft.id}`);
    try {
      const res = await api.sendOutreachLead(detail.lead.id, { draftId: draft.id, channelId: mailboxId });
      toast({ body: `Email ${draft.step} sent — replies land in Inbox${res.conversationId ? ' (open conversation)' : ''}` });
      await refreshAfterAction(detail.lead.id);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Send failed', type: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const openInboxConversation = (conversationId?: string | null) => {
    if (!conversationId) {
      toast({ body: 'No conversation yet — the inbox thread is created when the first email is sent', type: 'info' });
      return;
    }
    setSelectedLeadId(null);
    setDetail(null);
    window.location.hash = `#/inbox?conversation=${encodeURIComponent(conversationId)}`;
  };

  const downloadTemplate = () => {
    try {
      const blob = new Blob([OUTREACH_CSV_TEMPLATE], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'convocx-growth-leads-template.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { toast({ body: 'Could not create template', type: 'error' }); }
  };

  const visibleQualifiedCount = leads.filter((l) => l.status === 'qualified').length;

  return (
    <div className="ccx-growth ccx-page" data-testid="growth-page">
      <PageHeader
        title="Growth Agent"
        description="Find and qualify leads, prepare approval-first outreach drafts, and continue replies in Inbox."
        actions={
          <>
            <Button label="Import leads" icon={<SparklesIcon />} variant="primary" onClick={openImport} data-testid="growth-import-open" />
          </>
        }
      />

      <div className="ccx-growth__tabs" role="tablist" aria-label="Growth workspace">
        <button type="button" role="tab" aria-selected={tab === 'home'} className={`ccx-growth__tab${tab === 'home' ? ' is-active' : ''}`} onClick={() => setTab('home')} data-testid="growth-tab-home">
          Home
        </button>
        <button type="button" role="tab" aria-selected={tab === 'leads'} className={`ccx-growth__tab${tab === 'leads' ? ' is-active' : ''}`} onClick={() => setTab('leads')} data-testid="growth-tab-leads">
          Leads {metrics ? <span className="ccx-growth__tab-count">{metrics.total_leads}</span> : null}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'campaigns'} className={`ccx-growth__tab${tab === 'campaigns' ? ' is-active' : ''}`} onClick={() => setTab('campaigns')} data-testid="growth-tab-campaigns">
          Campaigns {metrics ? <span className="ccx-growth__tab-count">{campaigns.length}</span> : null}
        </button>
      </div>

      {loading ? (
        <div className="ccx-growth__state" data-testid="growth-loading">Loading Growth workspace…</div>
      ) : error ? (
        <div className="ccx-growth__state ccx-growth__state--error" data-testid="growth-error">
          {error}
          <Button label="Retry" variant="ghost" size="sm" onClick={() => { setLoading(true); setError(null); void loadOverview().catch((e: unknown) => setError(e instanceof Error ? e.message : 'Failed to load Growth')).finally(() => setLoading(false)); }} />
        </div>
      ) : (
        <>
          {tab === 'home' && (
            <div className="ccx-growth__home" data-testid="growth-home">
              <div className="ccx-growth__hero">
                <div>
                  <h2 className="ccx-growth__greeting">{greeting}, {firstName}</h2>
                  <p className="ccx-growth__hero-sub">
                    {new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
                    {' · '}Your agent has {metrics?.total_leads ?? 0} lead{metrics?.total_leads === 1 ? '' : 's'}, qualified {metrics?.qualified ?? 0} and sent {metrics?.sent_total ?? 0} email{metrics?.sent_total === 1 ? '' : 's'}.
                  </p>
                </div>
                <div className="ccx-growth__periods" aria-label="Activity windows">
                  <span>Today</span>
                  <span>7D</span>
                  <span>30D</span>
                </div>
              </div>

              {(metrics?.needs_review ?? 0) > 0 && (
                <div className="ccx-growth__attention ccx-growth__attention--review" data-testid="growth-review-banner">
                  <span className="ccx-growth__attention-icon">{uiSpark()}</span>
                  <div className="ccx-growth__attention-body">
                    <strong>{metrics?.needs_review} lead{(metrics?.needs_review ?? 0) === 1 ? '' : 's'} need review</strong>
                    <span>Research and drafts are ready — approve the ones worth contacting.</span>
                  </div>
                  <Button label="Review" icon={<ArrowIcon />} variant="primary" size="sm" onClick={() => { setTab('leads'); setStatusFilter('needs_review'); }} data-testid="growth-review-banner-open" />
                </div>
              )}

              {recentReplies.length > 0 && (
                <div className="ccx-growth__attention ccx-growth__attention--replies" data-testid="growth-replies-banner">
                  <div className="ccx-growth__attention-body">
                    <strong>{recentReplies.length} repl{recentReplies.length === 1 ? 'y' : 'ies'} need you</strong>
                    <span>
                      {recentReplies.slice(0, 2).map((r) => `${r.company_name}${r.is_hot ? ' (Hot)' : ''}`).join(' · ')}
                    </span>
                  </div>
                  <div className="ccx-growth__replies-actions">
                    {recentReplies.map((r) => (
                      <Button
                        key={r.id}
                        label={`Answer ${r.contact_name?.split(' ')[0] || r.company_name}`}
                        variant="primary"
                        size="sm"
                        icon={<ArrowIcon />}
                        onClick={() => openInboxConversation(r.conversation_id)}
                        data-testid={`growth-answer-${r.id}`}
                      />
                    ))}
                  </div>
                </div>
              )}

              <div className="ccx-growth__grid">
                <div className="ccx-growth__main">
                  <section className="ccx-growth__card" data-testid="growth-metrics">
                    <div className="ccx-growth__card-head">
                      <div>
                        <h3 className="ccx-growth__card-title">Pipeline</h3>
                        <p className="ccx-growth__card-desc">All time · human-approved outreach</p>
                      </div>
                      <Button label="Import leads" variant="ghost" size="sm" onClick={openImport} data-testid="growth-home-import" />
                    </div>
                    <div className="ccx-growth__metrics">
                      {[
                        { label: 'Leads found', value: metrics?.total_leads ?? 0, hint: `${metrics?.pending_research ?? 0} queued` },
                        { label: 'Needs review', value: metrics?.needs_review ?? 0, hint: 'waiting approval' },
                        { label: 'Approved', value: metrics?.approved ?? 0, hint: 'ready to send' },
                        { label: 'Contacted', value: metrics?.contacted ?? 0, hint: 'in sequence' },
                        { label: 'Replies', value: metrics?.replies ?? 0, hint: `${metrics?.hot ?? 0} hot` },
                        { label: 'Emails sent', value: metrics?.sent_total ?? 0, hint: `${metrics?.sent_7d ?? 0} this week` },
                      ].map((m) => (
                        <div className="ccx-growth__metric" key={m.label}>
                          <span className="ccx-growth__metric-label">{m.label}</span>
                          <strong className="ccx-growth__metric-value">{m.value}</strong>
                          <span className="ccx-growth__metric-hint">{m.hint}</span>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="ccx-growth__card" data-testid="growth-review-list">
                    <div className="ccx-growth__card-head">
                      <div>
                        <h3 className="ccx-growth__card-title">Needs review</h3>
                        <p className="ccx-growth__card-desc">The agent researched these leads and drafted a 3-email sequence.</p>
                      </div>
                      <Button label="View all" variant="ghost" size="sm" onClick={() => { setTab('leads'); setStatusFilter('needs_review'); }} data-testid="growth-home-review-all" />
                    </div>
                    {reviewLeads.length === 0 ? (
                      <div className="ccx-growth__empty" data-testid="growth-review-empty">
                        Nothing waiting for review. Import leads to let the agent research and draft outreach.
                      </div>
                    ) : (
                      <div className="ccx-growth__review-list">
                        {reviewLeads.map((lead) => (
                          <div className="ccx-growth__review-row" key={lead.id} data-testid={`growth-home-review-${lead.id}`}>
                            <div className="ccx-growth__review-main">
                              <strong>{lead.company_name}</strong>
                              <span>{[lead.contact_name, lead.contact_title].filter(Boolean).join(' · ') || lead.domain || lead.contact_email || 'Contact details pending'}</span>
                              {(lead.fit_reasons?.[0] || lead.fit_reasons?.[1]) && (
                                <small>{lead.fit_reasons?.slice(0, 2).join(' · ')}</small>
                              )}
                            </div>
                            <div className="ccx-growth__review-meta">
                              <span className="ccx-growth__score">{lead.score ?? '—'}</span>
                              <span className="ccx-growth__muted">{lead.campaign_name}</span>
                            </div>
                            <Button label="Review" variant="primary" size="sm" onClick={() => void openLeadDetail(lead.id)} data-testid={`growth-home-review-open-${lead.id}`} />
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <section className="ccx-growth__card" data-testid="growth-home-campaigns">
                    <div className="ccx-growth__card-head">
                      <div>
                        <h3 className="ccx-growth__card-title">Campaigns</h3>
                        <p className="ccx-growth__card-desc">Lead lists and sequence progress.</p>
                      </div>
                      <Button label="View all" variant="ghost" size="sm" onClick={() => setTab('campaigns')} data-testid="growth-home-campaigns-all" />
                    </div>
                    {campaigns.length === 0 ? (
                      <div className="ccx-growth__empty">No campaigns yet — import a CSV or domain list to start.</div>
                    ) : (
                      <div className="ccx-growth__campaign-list">
                        {campaigns.slice(0, 5).map((c) => (
                          <div className="ccx-growth__campaign-row" key={c.id}>
                            <div className="ccx-growth__campaign-main">
                              <strong>{c.name}</strong>
                              <span>{c.lead_count ?? 0} leads{c.pending_count ? ` · ${c.pending_count} queued` : ''} · {c.channel_name || 'No mailbox selected'}</span>
                            </div>
                            <div className="ccx-growth__campaign-stats">
                              <span><em>Sent</em><strong>{c.sent_count ?? 0}</strong></span>
                              <span><em>Replies</em><strong>{c.replied_count ?? 0}</strong></span>
                              <span><em>Hot</em><strong>{c.hot_count ?? 0}</strong></span>
                            </div>
                            <Button
                              label="Open"
                              variant="ghost"
                              size="sm"
                              onClick={() => { setCampaignFilter(c.id); setStatusFilter('all'); setTab('leads'); }}
                              data-testid={`growth-home-campaign-open-${c.id}`}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>

                <aside className="ccx-growth__side">
                  <section className="ccx-growth__card" data-testid="growth-activity-list">
                    <div className="ccx-growth__card-head">
                      <div>
                        <h3 className="ccx-growth__card-title">What the agent did</h3>
                        <p className="ccx-growth__card-desc">Recent agent activity</p>
                      </div>
                    </div>
                    {recentActivity.length === 0 ? (
                      <div className="ccx-growth__empty">No agent activity yet.</div>
                    ) : (
                      <ul className="ccx-growth__activity">
                        {recentActivity.map((a) => (
                          <li key={a.id}>
                            <span className="ccx-growth__activity-dot" aria-hidden="true" />
                            <div>
                              <span className="ccx-growth__activity-detail">{a.detail || a.type}</span>
                              <span className="ccx-growth__activity-meta">{[a.company_name, timeAgo(a.created_at)].filter(Boolean).join(' · ')}</span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section className="ccx-growth__card" data-testid="growth-setup-card">
                    <h3 className="ccx-growth__card-title">Sending &amp; AI</h3>
                    <div className="ccx-growth__setup-row">
                      <span className="ccx-growth__setup-label">Mailbox</span>
                      {connectedMailbox ? (
                        <span className="ccx-growth__setup-ok">✓ {connectedMailbox.name}</span>
                      ) : (
                        <span className="ccx-growth__setup-warn">No email mailbox connected — <a href="#/channels">connect one in Channels</a>.</span>
                      )}
                    </div>
                    <div className="ccx-growth__setup-row">
                      <span className="ccx-growth__setup-label">AI drafts</span>
                      {overview?.ai_configured ? (
                        <span className="ccx-growth__setup-ok">✓ OpenAI connected</span>
                      ) : (
                        <span className="ccx-growth__setup-warn">Smart template mode — add an OpenAI key in Services → OpenAI for richer drafts.</span>
                      )}
                    </div>
                    <div className="ccx-growth__setup-row">
                      <span className="ccx-growth__setup-label">Guardrail</span>
                      <span className="ccx-growth__muted">Human approval is required before every sequence send.</span>
                    </div>
                  </section>
                </aside>
              </div>
            </div>
          )}

          {tab === 'leads' && (
            <div className="ccx-growth__leads" data-testid="growth-leads">
              <div className="ccx-growth__toolbar">
                <div className="ccx-growth__filters" role="group" aria-label="Lead status">
                  {LEAD_FILTERS.map((f) => (
                    <button
                      type="button"
                      key={f.value}
                      className={`ccx-growth__filter${statusFilter === f.value ? ' is-active' : ''}`}
                      onClick={() => setStatusFilter(f.value)}
                      data-testid={`growth-filter-${f.value}`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <div className="ccx-growth__toolbar-end">
                  <label className="ccx-growth__search">
                    <span className="ccx-growth__search-icon">{SearchIcon()}</span>
                    <input
                      type="search"
                      placeholder="Search leads…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      data-testid="growth-leads-search"
                    />
                  </label>
                  <select
                    className="ccx-growth__select"
                    value={campaignFilter}
                    onChange={(e) => setCampaignFilter(e.target.value)}
                    aria-label="Campaign filter"
                    data-testid="growth-leads-campaign"
                  >
                    <option value="">All campaigns</option>
                    {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  {visibleQualifiedCount > 0 && (
                    <Button
                      label={`Approve all qualified (${visibleQualifiedCount})`}
                      variant="primary"
                      size="sm"
                      isDisabled={busy === 'bulk-approve'}
                      onClick={() => void bulkApprove()}
                      data-testid="growth-approve-all"
                    />
                  )}
                </div>
              </div>

              {leadsLoading ? (
                <div className="ccx-growth__state" data-testid="growth-leads-loading">Loading leads…</div>
              ) : leads.length === 0 ? (
                <div className="ccx-growth__empty-card" data-testid="growth-leads-empty">
                  <strong>No leads here yet</strong>
                  <span>Import a CSV or paste domains to let the agent research and qualify leads.</span>
                  <Button label="Import leads" variant="primary" size="sm" onClick={openImport} data-testid="growth-leads-empty-import" />
                </div>
              ) : (
                <div className="ccx-growth__lead-table" data-testid="growth-lead-list">
                  <div className="ccx-growth__lead-head">
                    <span>Company</span>
                    <span>Contact</span>
                    <span>Status</span>
                    <span>Score</span>
                    <span>Sequence</span>
                    <span />
                  </div>
                  {leads.map((l) => (
                    <div
                      key={l.id}
                      className={`ccx-growth__lead-row${selectedLeadId === l.id ? ' is-active' : ''}`}
                      onClick={() => void openLeadDetail(l.id)}
                      data-testid={`growth-lead-${l.id}`}
                    >
                      <div className="ccx-growth__company-cell">
                        <strong>{l.company_name}</strong>
                        <span>{l.domain || l.website_url || '—'}</span>
                        <small>{l.campaign_name}</small>
                      </div>
                      <div className="ccx-growth__contact-cell">
                        <span>{l.contact_name || 'No contact yet'}</span>
                        <small>{[l.contact_title, l.contact_email].filter(Boolean).join(' · ') || 'Add a contact before sending'}</small>
                      </div>
                      <div><StatusPill status={l.status} hot={l.is_hot} /></div>
                      <div className="ccx-growth__score-cell">{l.score ?? '—'}</div>
                      <div className="ccx-growth__sequence-cell">
                        {l.sent_count ?? 0}/3 sent
                        {l.status === 'qualified' && <small>drafts ready</small>}
                      </div>
                      <div className="ccx-growth__row-actions">
                        <Button
                          label={l.status === 'qualified' ? 'Review' : 'Open'}
                          variant={l.status === 'qualified' ? 'primary' : 'ghost'}
                          size="sm"
                          onClick={(e) => { e.stopPropagation(); void openLeadDetail(l.id); }}
                          data-testid={`growth-open-lead-${l.id}`}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'campaigns' && (
            <div className="ccx-growth__campaigns" data-testid="growth-campaigns">
              <div className="ccx-growth__toolbar">
                <div className="ccx-growth__toolbar-end ccx-growth__toolbar-end--full">
                  <Button label="Import leads" icon={<SparklesIcon />} variant="primary" onClick={openImport} data-testid="growth-campaigns-import" />
                </div>
              </div>
              {campaigns.length === 0 ? (
                <div className="ccx-growth__empty-card" data-testid="growth-campaigns-empty">
                  <strong>No campaigns yet</strong>
                  <span>Import a CSV or paste domains to create your first outreach campaign.</span>
                  <Button label="Import leads" variant="primary" size="sm" onClick={openImport} />
                </div>
              ) : (
                <div className="ccx-growth__campaign-grid" data-testid="growth-campaigns-list">
                  {campaigns.map((c) => (
                    <div className="ccx-growth__campaign-card" key={c.id} data-testid={`growth-campaign-card-${c.id}`}>
                      <div className="ccx-growth__card-head">
                        <div>
                          <h3 className="ccx-growth__card-title">{c.name}</h3>
                          <p className="ccx-growth__card-desc">{c.channel_name || 'No mailbox selected'} · {c.lead_count ?? 0} leads</p>
                        </div>
                        {c.pending_count ? <span className="ccx-growth__pill ccx-growth__pill--warn">{c.pending_count} queued</span> : null}
                      </div>
                      <div className="ccx-growth__campaign-stats ccx-growth__campaign-stats--wide">
                        <span><em>Needs review</em><strong>{c.qualified_count ?? 0}</strong></span>
                        <span><em>Approved</em><strong>{c.approved_count ?? 0}</strong></span>
                        <span><em>Sent</em><strong>{c.sent_count ?? 0}</strong></span>
                        <span><em>Replies</em><strong>{c.replied_count ?? 0}</strong></span>
                        <span><em>Hot</em><strong>{c.hot_count ?? 0}</strong></span>
                      </div>
                      <div className="ccx-growth__campaign-actions">
                        {(c.pending_count ?? 0) > 0 && (
                          <Button
                            label={busy === `run-${c.id}` ? 'Agent working…' : 'Run agent'}
                            icon={<SparklesIcon />}
                            variant="primary"
                            size="sm"
                            isDisabled={busy === `run-${c.id}`}
                            onClick={() => void runCampaign(c)}
                            data-testid={`growth-run-campaign-${c.id}`}
                          />
                        )}
                        <Button
                          label="Open leads"
                          variant="ghost"
                          size="sm"
                          onClick={() => { setCampaignFilter(c.id); setStatusFilter('all'); setTab('leads'); }}
                          data-testid={`growth-campaign-leads-${c.id}`}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Import dialog — CSV or domain list */}
      <Dialog isOpen={importOpen} onOpenChange={setImportOpen} width={640}>
        <Layout
          header={<DialogHeader title="Import leads" onOpenChange={setImportOpen} />}
          content={
            <LayoutContent>
              <div className="ccx-growth__import" data-testid="growth-import-dialog">
                <p className="ccx-growth__muted">
                  Paste a domain/website list (one per line) or upload a CSV. The agent researches public websites,
                  qualifies each lead and drafts a 3-email sequence for your approval — nothing sends automatically.
                </p>
                <TextInput autoComplete="off" label="Campaign name" value={importName} onChange={setImportName} data-testid="growth-import-campaign" />
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Mailbox for sending (optional now — can be chosen at send time)</span>
                  <select className="ccx-growth__select ccx-growth__select--full" value={importChannel} onChange={(e) => setImportChannel(e.target.value)} data-testid="growth-import-mailbox">
                    <option value="">Choose later</option>
                    {mailboxes.map((m) => (
                      <option key={m.id} value={m.id} disabled={!m.connected}>{m.name}{m.connected ? '' : ' (needs reconnect)'}</option>
                    ))}
                  </select>
                </label>
                <div className="ccx-growth__import-tools">
                  <Button label="Upload CSV" variant="ghost" size="sm" onClick={() => importFileRef.current?.click()} data-testid="growth-import-file-btn" />
                  <Button label="Download CSV template" variant="ghost" size="sm" onClick={downloadTemplate} data-testid="growth-import-template" />
                  <input
                    ref={importFileRef}
                    type="file"
                    accept=".csv,text/csv,.txt,text/plain"
                    style={{ display: 'none' }}
                    data-testid="growth-import-file"
                    onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void loadImportFile(f); }}
                  />
                </div>
                <TextArea
                  label="Domains / websites or CSV"
                  value={importText}
                  onChange={setImportText}
                  rows={7}
                  placeholder={'harborphysio.com\nbrightsmile.co\n\nor CSV: company,domain,name,email,title,location,industry'}
                  data-testid="growth-import-text"
                />
                <div className="ccx-growth__import-preview" data-testid="growth-import-preview">
                  {parsedImportRows.length > 0
                    ? `${parsedImportRows.length} lead${parsedImportRows.length === 1 ? '' : 's'} detected`
                    : 'No leads detected yet — paste domains or a CSV with a header row.'}
                </div>
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setImportOpen(false)} />
                  <Button
                    label={importing ? 'Importing & researching…' : `Import & run agent${parsedImportRows.length ? ` (${parsedImportRows.length})` : ''}`}
                    variant="primary"
                    isDisabled={importing || parsedImportRows.length === 0}
                    onClick={() => void submitImport()}
                    data-testid="growth-import-submit"
                  />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      {/* Lead review / sequence / activity dialog */}
      <Dialog
        isOpen={selectedLeadId != null}
        onOpenChange={(open) => { if (!open) { setSelectedLeadId(null); setDetail(null); } }}
        width={880}
      >
        <Layout
          header={<DialogHeader title={detail?.lead.company_name ? `Lead · ${detail.lead.company_name}` : 'Lead review'} onOpenChange={(open) => { if (!open) { setSelectedLeadId(null); setDetail(null); } }} />}
          content={
            <LayoutContent>
              {detailLoading && !detail ? (
                <div className="ccx-growth__state">Loading lead…</div>
              ) : !detail ? (
                <div className="ccx-growth__state">Could not load this lead.</div>
              ) : (
                <div className="ccx-growth__detail" data-testid="growth-lead-dialog">
                  <div className="ccx-growth__detail-head">
                    <div className="ccx-growth__detail-title">
                      <div>
                        <strong>{detail.lead.company_name}</strong>
                        <span>
                          {detail.lead.domain || detail.lead.website_url || 'No website'}
                          {detail.lead.website_url && (
                            <> · <a href={detail.lead.website_url} target="_blank" rel="noreferrer">Open site ↗</a></>
                          )}
                        </span>
                      </div>
                      <div className="ccx-growth__detail-score">
                        <span className="ccx-growth__score">{detail.lead.score ?? '—'}</span>
                        <small>fit score</small>
                      </div>
                    </div>
                    <div className="ccx-growth__detail-actions">
                      <StatusPill status={detail.lead.status} hot={detail.lead.is_hot} />
                      {detail.lead.status === 'qualified' && (
                        <>
                          <Button
                            label={busy === `approve-${detail.lead.id}` ? 'Approving…' : 'Approve & prepare sequence'}
                            variant="primary"
                            size="sm"
                            isDisabled={busy === `approve-${detail.lead.id}`}
                            onClick={() => void approveLead(detail.lead.id)}
                            data-testid="growth-approve-lead"
                          />
                          <Button
                            label="Dismiss"
                            variant="ghost"
                            size="sm"
                            isDisabled={busy === `reject-${detail.lead.id}`}
                            onClick={() => void rejectLead(detail.lead.id)}
                            data-testid="growth-reject-lead"
                          />
                        </>
                      )}
                      {detail.lead.status === 'approved' && (
                        <Button label="Dismiss" variant="ghost" size="sm" onClick={() => void rejectLead(detail.lead.id)} data-testid="growth-reject-lead" />
                      )}
                      {detail.lead.status === 'contacted' && (
                        <Button label="Unsubscribe" variant="ghost" size="sm" onClick={() => void unsubscribeLead(detail.lead.id)} data-testid="growth-unsubscribe-lead" />
                      )}
                      {detail.lead.conversation_id && (
                        <Button
                          label="Open in Inbox"
                          variant="ghost"
                          size="sm"
                          onClick={() => openInboxConversation(detail.lead.conversation_id)}
                          data-testid="growth-open-inbox"
                        />
                      )}
                    </div>
                  </div>

                  {detail.lead.status === 'replied' && (
                    <div className="ccx-growth__notice ccx-growth__notice--good" data-testid="growth-replied-notice">
                      Replied{detail.lead.is_hot ? ' · Hot lead' : ''} — follow-ups stopped. Continue the conversation in Inbox.
                      {detail.lead.conversation_id && (
                        <Button label="Answer in Inbox" variant="primary" size="sm" onClick={() => openInboxConversation(detail.lead.conversation_id)} data-testid="growth-answer-inbox" />
                      )}
                    </div>
                  )}
                  {detail.lead.status === 'unsubscribed' && (
                    <div className="ccx-growth__notice ccx-growth__notice--warn">Unsubscribed — no further sequence emails will be sent.</div>
                  )}
                  {detail.lead.status === 'rejected' && (
                    <div className="ccx-growth__notice ccx-growth__notice--warn">Not a fit / dismissed. You can adjust the contact details and re-run research if needed.</div>
                  )}

                  <div className="ccx-growth__detail-grid">
                    <div className="ccx-growth__detail-main">
                      <div className="ccx-growth__section">
                        <h4>Why the agent picked it</h4>
                        {detail.lead.research?.summary && <p className="ccx-growth__summary">{String(detail.lead.research.summary)}</p>}
                        {(detail.lead.fit_reasons ?? []).length > 0 ? (
                          <ul className="ccx-growth__reasons">
                            {(detail.lead.fit_reasons ?? []).map((r, i) => <li key={i}>{r}</li>)}
                          </ul>
                        ) : (
                          <p className="ccx-growth__muted">No qualification reasons stored yet.</p>
                        )}
                        {detail.lead.research?.title && (
                          <p className="ccx-growth__research-meta">
                            Source: <a href={detail.lead.research.url || detail.lead.website_url || '#'} target="_blank" rel="noreferrer">{detail.lead.research.title}</a>
                          </p>
                        )}
                        {detail.lead.research_error && <p className="ccx-growth__warn-text">Research note: {detail.lead.research_error}</p>}
                      </div>

                      <div className="ccx-growth__section">
                        <div className="ccx-growth__section-head">
                          <h4>What this lead gets</h4>
                          <span className="ccx-growth__muted">Editable 3-email sequence</span>
                        </div>
                        {detail.drafts.length === 0 ? (
                          <div className="ccx-growth__empty">
                            No drafts yet.{' '}
                            {(detail.lead.status === 'new' || detail.lead.status === 'qualified' || detail.lead.status === 'rejected') && (
                              <Button label="Run research & draft" size="sm" variant="primary" onClick={async () => { setBusy('research'); try { await api.researchOutreachLead(detail.lead.id); toast({ body: 'Research and drafts updated' }); await refreshAfterAction(detail.lead.id); } catch (err: unknown) { toast({ body: err instanceof Error ? err.message : 'Research failed', type: 'error' }); } finally { setBusy(null); } }} data-testid="growth-run-lead" />
                            )}
                          </div>
                        ) : (
                          <>
                            <div className="ccx-growth__sequence-tabs" role="tablist" aria-label="Sequence drafts">
                              {detail.drafts.map((d) => (
                                <button
                                  key={d.id}
                                  type="button"
                                  role="tab"
                                  aria-selected={activeDraft?.id === d.id}
                                  className={`ccx-growth__sequence-tab${activeDraft?.id === d.id ? ' is-active' : ''}`}
                                  onClick={() => setActiveStep(d.step)}
                                  data-testid={`growth-draft-tab-${d.step}`}
                                >
                                  {d.step === 1 ? 'Email 1' : d.step === 2 ? 'Follow-up 1' : 'Follow-up 2'}
                                  <small>{d.status === 'sent' ? 'Sent' : d.status === 'approved' ? 'Approved' : d.status === 'skipped' ? 'Skipped' : 'Draft'}</small>
                                </button>
                              ))}
                            </div>
                            {activeDraft && (
                              <div className="ccx-growth__draft" data-testid="growth-draft-editor">
                                <TextInput
                                  autoComplete="off"
                                  label="Subject"
                                  value={activeEdit.subject}
                                  onChange={(v) => setDraftEdits((prev) => ({ ...prev, [activeDraft.id]: { ...activeEdit, subject: v } }))}
                                  isDisabled={activeDraft.status === 'sent' || activeDraft.status === 'skipped'}
                                  data-testid="growth-draft-subject"
                                />
                                <TextArea
                                  label="Body"
                                  value={activeEdit.body}
                                  onChange={(v) => setDraftEdits((prev) => ({ ...prev, [activeDraft.id]: { ...activeEdit, body: v } }))}
                                  rows={11}
                                  isDisabled={activeDraft.status === 'sent' || activeDraft.status === 'skipped'}
                                  data-testid="growth-draft-body"
                                />
                                <div className="ccx-growth__draft-actions">
                                  {activeDraft.status !== 'sent' && activeDraft.status !== 'skipped' && (
                                    <Button
                                      label={busy === `save-draft-${activeDraft.id}` ? 'Saving…' : 'Save draft'}
                                      variant="ghost"
                                      size="sm"
                                      isDisabled={busy === `save-draft-${activeDraft.id}`}
                                      onClick={() => void saveDraft(activeDraft)}
                                      data-testid="growth-draft-save"
                                    />
                                  )}
                                  {activeDraft.status === 'sent' && (
                                    <span className="ccx-growth__sent-note" data-testid="growth-draft-sent">
                                      Sent {timeAgo(activeDraft.sent_at)}{detail.lead.conversation_id ? ' · replies appear in Inbox' : ''}
                                    </span>
                                  )}
                                  {activeDraft.status === 'draft' && (
                                    <span className="ccx-growth__muted">
                                      {detail.lead.status === 'qualified' ? 'Approve this lead to unlock sending.' : 'Draft is ready to approve.'}
                                    </span>
                                  )}
                                  {activeDraft.status === 'approved' && (
                                    <span className="ccx-growth__draft-send">
                                      <select
                                        className="ccx-growth__select"
                                        value={mailboxId}
                                        onChange={(e) => setMailboxId(e.target.value)}
                                        aria-label="Send from mailbox"
                                        data-testid="growth-send-mailbox"
                                      >
                                        {mailboxes.length === 0 && <option value="">No mailbox connected</option>}
                                        {mailboxes.map((m) => (
                                          <option key={m.id} value={m.id} disabled={!m.connected}>{m.name}{m.connected ? '' : ' (reconnect)'}</option>
                                        ))}
                                      </select>
                                      <Button
                                        label={busy === `send-draft-${activeDraft.id}` ? 'Sending…' : `Send ${activeDraft.step === 1 ? 'Email 1' : activeDraft.step === 2 ? 'Follow-up 1' : 'Follow-up 2'}`}
                                        variant="primary"
                                        size="sm"
                                        isDisabled={!mailboxId || busy === `send-draft-${activeDraft.id}`}
                                        onClick={() => void sendDraft(activeDraft)}
                                        data-testid="growth-draft-send"
                                      />
                                    </span>
                                  )}
                                </div>
                                {!connectedMailbox && activeDraft.status === 'approved' && (
                                  <p className="ccx-growth__warn-text">
                                    No connected email mailbox. <a href="#/channels">Connect an email channel</a> before sending.
                                  </p>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    <aside className="ccx-growth__detail-side">
                      <div className="ccx-growth__section">
                        <h4>Contact</h4>
                        <div className="ccx-growth__edit-grid">
                          <TextInput autoComplete="off" label="Name" value={editContact.name} onChange={(v) => setEditContact((p) => ({ ...p, name: v }))} data-testid="growth-edit-name" />
                          <TextInput autoComplete="off" label="Title" value={editContact.title} onChange={(v) => setEditContact((p) => ({ ...p, title: v }))} data-testid="growth-edit-title" />
                          <TextInput autoComplete="off" label="Email" value={editContact.email} onChange={(v) => setEditContact((p) => ({ ...p, email: v }))} data-testid="growth-edit-email" />
                          <TextInput autoComplete="off" label="Company" value={editContact.company} onChange={(v) => setEditContact((p) => ({ ...p, company: v }))} data-testid="growth-edit-company" />
                        </div>
                        <Button label={busy === 'save-contact' ? 'Saving…' : 'Save lead details'} size="sm" variant="ghost" isDisabled={busy === 'save-contact'} onClick={() => void saveContact()} data-testid="growth-contact-save" />
                      </div>

                      <div className="ccx-growth__section">
                        <h4>Activity</h4>
                        {detail.activities.length === 0 ? (
                          <p className="ccx-growth__muted">No activity yet.</p>
                        ) : (
                          <ul className="ccx-growth__activity ccx-growth__activity--compact" data-testid="growth-detail-activity">
                            {detail.activities.map((a) => (
                              <li key={a.id}>
                                <span className="ccx-growth__activity-dot" aria-hidden="true" />
                                <div>
                                  <span className="ccx-growth__activity-detail">{a.detail || a.type}</span>
                                  <span className="ccx-growth__activity-meta">{timeAgo(a.created_at)}</span>
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </aside>
                  </div>
                </div>
              )}
            </LayoutContent>
          }
        />
      </Dialog>
    </div>
  );
}

function uiSpark(): React.ReactNode {
  return <SparklesIcon />;
}
