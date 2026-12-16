/**
 * Campaigns (broadcasts) — send a message to a segment of conversations.
 *
 * Pick a channel (WhatsApp / Email / others), optionally narrow to a segment
 * (a label = group of conversations), and send a template or a fresh body.
 * The backend fans out through each channel's real send path and reports
 * sent / failed tallies per recipient.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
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
import type { Campaign } from '../../inbox/types';
import { parseContactsCsv, CONTACTS_CSV_TEMPLATE, type ParsedRecipient } from '../../inbox/csv';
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

const MegaphoneIcon = () => stroke(<path d="M3 11l18-7v18l-18-7v-4zm0 0H2a1 1 0 0 0-1 1v2a1 1 0 0 0 1 1h1m3 4.5V21a2 2 0 0 0 2 2h1l1-5.5M14 8.5v9" />);

const STATUS_CLASS: Record<string, string> = {
  draft: 'pending',
  sent: 'approved',
  failed: 'rejected',
};

export interface CampaignsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function CampaignsPage(_props: CampaignsPageProps) {
  const toast = useToast();
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [channels, setChannels] = useState<{ id: string; name: string; platform: string }[]>([]);
  const [labels, setLabels] = useState<{ id: string; name: string }[]>([]);
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftChannel, setDraftChannel] = useState('');
  const [draftSegment, setDraftSegment] = useState('');
  const [draftTemplate, setDraftTemplate] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [csvRecipients, setCsvRecipients] = useState<ParsedRecipient[]>([]);
  const [csvFileName, setCsvFileName] = useState('');
  const csvRef = useRef<HTMLInputElement | null>(null);

  const downloadCampaignTemplate = () => {
    try {
      const blob = new Blob([CONTACTS_CSV_TEMPLATE], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'convocx-campaign-recipients.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { toast({ body: 'Could not create template', type: 'error' }); }
  };

  const loadCampaignCsv = async (file: File) => {
    try {
      const rows = parseContactsCsv(await file.text());
      if (rows.length === 0) {
        toast({ body: 'No recipients with email/phone found in that CSV', type: 'error' });
        return;
      }
      setCsvRecipients(rows);
      setCsvFileName(file.name);
      toast({ body: `${rows.length} recipients loaded from ${file.name}` });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not read CSV', type: 'error' });
    }
  };

  const resendFailed = async (c: Campaign) => {
    setSendingId(c.id);
    try {
      const res = await api.resendCampaignFailed(c.id);
      toast({ body: `Resent ${res.retried} failed recipient${res.retried === 1 ? '' : 's'} — ${res.sent} sent, ${res.failed} still failed`, type: res.failed > 0 ? 'error' : 'info' });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Resend failed', type: 'error' });
    } finally {
      setSendingId(null);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [{ campaigns: rows }, { channels: chs }, { labels: lbs }, { templates: tps }] = await Promise.all([
        api.listCampaigns(),
        api.listChannels(),
        api.listLabels(),
        api.listTemplates(),
      ]);
      setCampaigns(rows ?? []);
      setChannels((chs ?? []).map((c) => ({ id: c.id, name: c.name, platform: c.platform })));
      setLabels((lbs ?? []).map((l) => ({ id: l.id, name: l.name })));
      setTemplates((tps ?? []).map((t) => ({ id: t.id, name: t.name })));
      setDraftChannel((prev) => prev || (chs ?? [])[0]?.id || '');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load campaigns');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openEdit = (c: Campaign) => {
    setEditingId(c.id);
    setDraftName(c.name);
    setDraftChannel(c.channel_id ?? '');
    setDraftTemplate(c.template_id ?? '');
    setDraftSegment(c.segment_label_id ?? '');
    setDraftBody(c.body ?? '');
    setCreateOpen(true);
  };

  const create = async () => {
    if (!draftName.trim() || !draftChannel) {
      toast({ body: 'Campaign needs a name and a channel', type: 'error' });
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await api.updateCampaign(editingId, {
          name: draftName.trim(),
          channelId: draftChannel,
          templateId: draftTemplate || undefined,
          segmentLabelId: draftSegment || null,
          body: draftTemplate ? undefined : draftBody.trim() || undefined,
        });
        toast({ body: 'Draft campaign updated' });
      } else {
        await api.createCampaign({
          name: draftName.trim(),
          channelId: draftChannel,
          templateId: draftTemplate || undefined,
          segmentLabelId: draftSegment || null,
          body: draftTemplate ? undefined : draftBody.trim() || undefined,
          ...(csvRecipients.length > 0 ? { recipients: csvRecipients } : {}),
        });
        toast({ body: 'Campaign created as a draft' });
      }
      setCreateOpen(false);
      setEditingId(null);
      setDraftName('');
      setDraftTemplate('');
      setDraftSegment('');
      setDraftBody('');
      setCsvRecipients([]);
      setCsvFileName('');
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const send = async (c: Campaign) => {
    setSendingId(c.id);
    try {
      const { campaign, errors } = await api.sendCampaign(c.id);
      toast({
        body: `${campaign.sent} sent, ${campaign.failed} failed${campaign.total ? ` of ${campaign.total}` : ''}`,
        type: campaign.failed > 0 ? 'error' : 'info',
      });
      if (errors && errors.length > 0) {
        toast({ body: `First failure: ${errors[0]}`, type: 'error' });
      }
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Send failed', type: 'error' });
    } finally {
      setSendingId(null);
    }
  };

  return (
    <div className="ccx-templates ccx-page">
      <div className="ccx-page__header" data-testid="ccx-templates-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Campaigns</h1>
          <p className="ccx-page__desc">Broadcasts and scheduled sends.</p>
        </div>
      </div>
    <div className="ccx-channels__toolbar">
      <Button
        label="New campaign"
        icon={<MegaphoneIcon />}
        variant="primary"
        onClick={() => { setEditingId(null); setCreateOpen(true); }}
        data-testid="campaigns-new"
      />
    </div>

    {loading ? (
      <div className="ccx-channels__state" data-testid="campaigns-loading">Loading campaigns…</div>
    ) : error ? (
      <div className="ccx-channels__state ccx-channels__state--error" data-testid="campaigns-error">
        {error}
        <Button label="Retry" variant="ghost" onClick={() => void load()} />
      </div>
    ) : campaigns.length === 0 ? (
      <div className="ccx-channels__state" data-testid="campaigns-empty">
        No campaigns yet — create one to broadcast a template message to a segment.
      </div>
    ) : (
      <div className="ccx-templates__list" data-testid="campaigns-list">
        {campaigns.map((c) => (
          <div className="ccx-templates__row" key={c.id} data-testid="campaigns-row">
            <div className="ccx-templates__row-main">
              <div className="ccx-templates__wa-rowhead">
                <span className="ccx-templates__name">{c.name}</span>
                <span className={`ccx-templates__wa-status ccx-templates__wa-status--${STATUS_CLASS[c.status] ?? 'pending'}`} data-testid={`campaigns-status-${c.id}`}>
                  {c.status}
                </span>
              </div>
              <span className="ccx-templates__body-preview">{c.body}</span>
              <span className="ccx-templates__wa-meta">
                {c.channel_name || 'Channel removed'} · {c.recipients && c.recipients.length > 0 ? `CSV recipients (${c.recipients.length})` : c.segment_name ? `Segment: ${c.segment_name}` : 'All conversations'}
                {c.template_name ? ` · Template: ${c.template_name}` : ''}
              </span>
            </div>
            <div className="ccx-templates__row-actions">
              {c.total > 0 && (
                <span className="ccx-templates__wa-meta" data-testid={`campaigns-tally-${c.id}`}>
                  {c.sent}/{c.total} sent{c.failed ? ` · ${c.failed} failed` : ''}
                </span>
              )}
              {c.status === 'draft' && (
                <Button
                  label="Edit draft"
                  variant="ghost"
                  size="sm"
                  onClick={() => openEdit(c)}
                  data-testid={`campaigns-edit-${c.id}`}
                />
              )}
              {c.failed > 0 && (
                <Button
                  label={`Resend to missed (${c.failed_recipients ?? c.failed})`}
                  variant="ghost"
                  size="sm"
                  isDisabled={sendingId === c.id}
                  onClick={() => void resendFailed(c)}
                  data-testid={`campaigns-resend-failed-${c.id}`}
                />
              )}
              <Button
                label={c.status === 'sent' ? 'Send again' : `Send campaign`}
                variant={c.status === 'sent' ? 'ghost' : 'primary'}
                size="sm"
                isDisabled={sendingId === c.id}
                onClick={() => void send(c)}
                data-testid={`campaigns-send-${c.id}`}
              />
            </div>
          </div>
        ))}
      </div>
    )}

    <Dialog isOpen={createOpen} onOpenChange={setCreateOpen} width={560}>
      <Layout
        header={<DialogHeader title={editingId ? 'Edit draft campaign' : 'New campaign'} onOpenChange={(o) => { setCreateOpen(o); if (!o) setEditingId(null); }} />}
        content={
          <LayoutContent>
            <div className="ccx-templates__editor">
              <p className="ccx-channels__cred-desc">
                The broadcast uses the channel's own send path (WhatsApp Cloud API, Gmail, …) and only reaches conversations on that channel.
              </p>
              <div className="ccx-templates__editor-row">
                <TextInput autoComplete="off" label="Campaign name" value={draftName} onChange={setDraftName} data-testid="campaigns-name-input" />
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Channel</span>
                  <select className="ccx-templates__wa-select" value={draftChannel} onChange={(e) => setDraftChannel(e.target.value)} data-testid="campaigns-channel-input">
                    {channels.length === 0 && <option value="">No channels connected</option>}
                    {channels.map((c) => (
                      <option key={c.id} value={c.id}>{c.name} ({c.platform})</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="ccx-templates__editor-row">
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Segment (tag group)</span>
                  <select className="ccx-templates__wa-select" value={draftSegment} onChange={(e) => setDraftSegment(e.target.value)} data-testid="campaigns-segment-input">
                    <option value="">All conversations on the channel</option>
                    {labels.map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </label>
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Template</span>
                  <select className="ccx-templates__wa-select" value={draftTemplate} onChange={(e) => setDraftTemplate(e.target.value)} data-testid="campaigns-template-input">
                    <option value="">Write a new message</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </label>
              </div>
              {!draftTemplate && (
                <div className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Message body</span>
                  <TextArea label="" value={draftBody} onChange={(v) => setDraftBody(v)} data-testid="campaigns-body-input" />
                </div>
              )}
              <div className="ccx-templates__field" data-testid="campaigns-csv-section">
                <span className="ccx-templates__field-label">CSV recipients (optional — email / WhatsApp)</span>
                <p className="ccx-channels__cred-desc">
                  Upload your contact list (columns: name, email, phone). Recipients are added as CRM contacts and
                  messaged directly — <strong>only those who reply appear in the inbox</strong>, so your conversation list
                  isn’t buried. Supports Email and WhatsApp channels; failed sends can be retried anytime.
                </p>
                <div className="ccx-channels__cred-actions">
                  <Button label="Download CSV template" variant="ghost" size="sm" onClick={downloadCampaignTemplate} data-testid="campaigns-csv-template" />
                  <Button label="Choose CSV…" variant="ghost" size="sm" onClick={() => csvRef.current?.click()} data-testid="campaigns-csv-choose" />
                  <input
                    ref={csvRef}
                    type="file"
                    accept=".csv,text/csv"
                    style={{ display: 'none' }}
                    data-testid="campaigns-csv-input"
                    onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void loadCampaignCsv(f); }}
                  />
                  {csvRecipients.length > 0 && (
                    <>
                      <span className="ccx-templates__wa-meta" data-testid="campaigns-csv-count">{csvFileName}: {csvRecipients.length} recipients</span>
                      <Button label="Clear" variant="ghost" size="sm" onClick={() => { setCsvRecipients([]); setCsvFileName(''); }} data-testid="campaigns-csv-clear" />
                    </>
                  )}
                </div>
              </div>
              <div className="ccx-channels__cred-actions">
                <Button label="Cancel" variant="ghost" onClick={() => setCreateOpen(false)} />
                <Button label="Create campaign" variant="primary" isDisabled={saving} onClick={() => void create()} data-testid="campaigns-save" />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>
  </div>
  );
}
