/**
 * Message Templates (AllPost parity).
 *
 * Two sections:
 *  1. Workspace message templates — email / SMS / canned / broadcast bodies
 *     with {{token}} variables, grouped by category. Tokens are inserted
 *     from a grouped token tray (Contact / Conversation / Team / Date).
 *  2. WhatsApp templates — live from the Meta Cloud API via the connected
 *     WhatsApp channel: create (submitted for Meta review), delete, and the
 *     Meta approval status (PENDING / APPROVED / REJECTED / PAUSED) so the
 *     team never has to visit Meta Business Manager to check it.
 */
import { useCallback, useEffect, useState } from 'react';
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
import { CannedPage } from './CannedPage';
import type { MessageTemplate, WhatsAppTemplate } from '../../inbox/types';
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
const PencilIcon = () => stroke(<path d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" />);
const TrashIcon = () => stroke(<path d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />);

/** Insertable tokens, grouped like AllPost's template variables. */
const TOKEN_GROUPS: { group: string; tokens: string[] }[] = [
  { group: 'Contact', tokens: ['first_name', 'last_name', 'email', 'phone'] },
  { group: 'Conversation', tokens: ['conversation_subject', 'conversation_channel', 'last_message'] },
  { group: 'Team', tokens: ['agent_name', 'workspace_name'] },
  { group: 'Date', tokens: ['current_date', 'current_time'] },
];

/** Sample values for token previews (AllPost-style dummy fill). */
const TOKEN_SAMPLES: Record<string, string> = {
  first_name: 'Ade', last_name: 'Okafor', email: 'ade@example.com', phone: '+234 801 234 5678',
  conversation_subject: 'Order #1043', conversation_channel: 'WhatsApp', last_message: 'Where is my order?',
  agent_name: 'Tunde', workspace_name: 'Acme Support',
  current_date: new Date().toLocaleDateString(), current_time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
};

/** Replace {{tokens}} with sample values; numbered {{1}} slots get Slot 1, 2… */
function previewText(body: string): string {
  return body
    .replace(/\{\{(\d+)\}\}/g, (_, n) => `Sample ${n}`)
    .replace(/\{\{([a-z_]+)\}\}/gi, (_, key) => TOKEN_SAMPLES[key.toLowerCase()] ?? `Sample ${key}`);
}

const PLATFORMS: { value: string; label: string }[] = [
  { value: 'inline', label: 'Any channel (inline)' },
  { value: 'email', label: 'Email' },
  { value: 'sms', label: 'SMS' },
  { value: 'whatsapp', label: 'WhatsApp' },
];

const WA_CATEGORIES = ['MARKETING', 'UTILITY', 'AUTHENTICATION'];
const WA_LANGUAGES = ['en_US', 'en_GB', 'en', 'fr', 'es', 'pt_BR', 'de', 'ar', 'hi', 'yo'];

/** Meta approval status → badge tone. */
const WA_STATUS_CLASS: Record<string, string> = {
  APPROVED: 'approved',
  PENDING: 'pending',
  REJECTED: 'rejected',
  PAUSED: 'pending',
};

export interface TemplatesPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function TemplatesPage(_props: TemplatesPageProps) {
  const toast = useToast();
  const [tab, setTab] = useState<'templates' | 'canned' | 'whatsapp' | 'replies'>('templates');
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // editor state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftCategory, setDraftCategory] = useState('General');
  const [draftPlatform, setDraftPlatform] = useState('inline');
  const [draftSubject, setDraftSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<MessageTemplate | null>(null);

  // WhatsApp section
  const [waChannels, setWaChannels] = useState<{ id: string; name: string }[]>([]);
  const [waChannelId, setWaChannelId] = useState<string>('');
  const [waTemplates, setWaTemplates] = useState<WhatsAppTemplate[]>([]);
  const [waLoading, setWaLoading] = useState(false);
  const [waError, setWaError] = useState<string | null>(null);
  const [waEditorOpen, setWaEditorOpen] = useState(false);
  const [waName, setWaName] = useState('');
  const [waCategory, setWaCategory] = useState('UTILITY');
  const [waLanguage, setWaLanguage] = useState('en_US');
  const [waHeader, setWaHeader] = useState('');
  const [waBody, setWaBody] = useState('');
  const [waFooter, setWaFooter] = useState('');
  const [waSaving, setWaSaving] = useState(false);
  const [waDeleting, setWaDeleting] = useState<WhatsAppTemplate | null>(null);
  const [waSyncing, setWaSyncing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [{ templates: rows }, { channels }] = await Promise.all([
        api.listTemplates(),
        api.listChannels(),
      ]);
      setTemplates(rows ?? []);
      const whatsapps = (channels ?? []).filter((c) => c.platform === 'whatsapp');
      setWaChannels(whatsapps.map((c) => ({ id: c.id, name: c.name })));
      setWaChannelId((prev) => prev || (whatsapps[0]?.id ?? ''));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load templates');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Re-pull the channel's templates straight from Meta Cloud API — picks up
   *  approvals/rejections that happened since the last look (created via
   *  webhook on Meta's side or manually in Meta Business Manager). */
  const syncWa = async () => {
    if (!waChannelId) return;
    setWaSyncing(true);
    try {
      const { templates: rows } = await api.listWhatsAppTemplates(waChannelId);
      setWaTemplates(rows ?? []);
      const approved = (rows ?? []).filter((x) => x.status === 'APPROVED').length;
      toast({ body: `Synced from Meta — ${rows?.length ?? 0} templates (${approved} approved)` });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Sync failed', type: 'error' });
    } finally {
      setWaSyncing(false);
    }
  };

  const loadWaTemplates = useCallback(async (channelId: string) => {
    if (!channelId) return;
    setWaLoading(true);
    setWaError(null);
    try {
      const { templates: rows } = await api.listWhatsAppTemplates(channelId);
      setWaTemplates(rows ?? []);
    } catch (err: unknown) {
      setWaError(err instanceof Error ? err.message : 'Failed to load WhatsApp templates');
      setWaTemplates([]);
    } finally {
      setWaLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWaTemplates(waChannelId);
  }, [waChannelId, loadWaTemplates]);


  const openCreate = () => {
    setEditingId(null);
    setDraftName('');
    setDraftCategory('General');
    setDraftPlatform('inline');
    setDraftSubject('');
    setDraftBody('');
    setEditorOpen(true);
  };

  const openEdit = (t: MessageTemplate) => {
    setEditingId(t.id);
    setDraftName(t.name);
    setDraftCategory(t.category || 'General');
    setDraftPlatform(t.platform || 'inline');
    setDraftSubject(t.subject ?? '');
    setDraftBody(t.body);
    setEditorOpen(true);
  };

  const applyTemplate = async (t: MessageTemplate) => {
    try {
      await navigator.clipboard.writeText(t.body);
      toast({ body: 'Template copied — paste it into any conversation or broadcast' });
    } catch {
      toast({ body: 'Clipboard unavailable — open the template to copy manually', type: 'error' });
    }
  };

  const insertToken = (token: string) => {
    setDraftBody((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}{{${token}}}`);
  };

  const save = async () => {
    const name = draftName.trim();
    if (!name || !draftBody.trim()) {
      toast({ body: 'Template needs a name and a body', type: 'error' });
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await api.updateTemplate(editingId, {
          name,
          category: draftCategory.trim() || 'General',
          platform: draftPlatform,
          subject: draftPlatform === 'email' ? draftSubject || undefined : undefined,
          body: draftBody,
        });
        toast({ body: 'Template updated' });
      } else {
        await api.createTemplate({
          name,
          category: draftCategory.trim() || 'General',
          platform: draftPlatform as 'inline' | 'email' | 'sms' | 'whatsapp',
          subject: draftPlatform === 'email' ? draftSubject || undefined : undefined,
          body: draftBody,
        });
        toast({ body: 'Template created' });
      }
      setEditorOpen(false);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const destroy = async () => {
    if (!deleting) return;
    try {
      await api.deleteTemplate(deleting.id);
      toast({ body: `${deleting.name} deleted` });
      setDeleting(null);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Delete failed', type: 'error' });
      setDeleting(null);
    }
  };

  const saveWa = async () => {
    if (!waChannelId || !waName.trim() || !waBody.trim()) {
      toast({ body: 'WhatsApp template needs a name and a body', type: 'error' });
      return;
    }
    setWaSaving(true);
    try {
      await api.createWhatsAppTemplate(waChannelId, {
        name: waName.trim(),
        category: waCategory,
        language: waLanguage,
        body: waBody,
        header: waHeader || undefined,
        footer: waFooter || undefined,
        example: undefined,
      });
      toast({ body: 'Submitted to Meta for approval — status will update here' });
      setWaEditorOpen(false);
      setWaName('');
      setWaHeader('');
      setWaBody('');
      setWaFooter('');
      void loadWaTemplates(waChannelId);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Create failed', type: 'error' });
    } finally {
      setWaSaving(false);
    }
  };

  const destroyWa = async () => {
    if (!waDeleting || !waChannelId) return;
    try {
      await api.deleteWhatsAppTemplate(waChannelId, waDeleting.name);
      toast({ body: `${waDeleting.name} deleted from Meta` });
      setWaDeleting(null);
      void loadWaTemplates(waChannelId);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Delete failed', type: 'error' });
      setWaDeleting(null);
    }
  };

  const waBodyText = (t: WhatsAppTemplate): string => {
    const body = t.components?.find((c) => c.type === 'BODY') as { text?: string } | undefined;
    return body?.text ?? '—';
  };

  return (
    <div className="ccx-templates ccx-page">
      <div className="ccx-page__header" data-testid="ccx-templates-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Message Templates</h1>
          <p className="ccx-page__desc">WhatsApp templates and saved content.</p>
        </div>
      </div>
    <div className="ccx-templates__tabs" data-testid="templates-tabs">
      <button type="button" className={tab === 'templates' ? 'is-active' : ''} onClick={() => setTab('templates')} data-testid="templates-tab-templates">Message Templates</button>
      <button type="button" className={tab === 'canned' ? 'is-active' : ''} onClick={() => setTab('canned')} data-testid="templates-tab-canned">Canned Responses</button>
      <button type="button" className={tab === 'whatsapp' ? 'is-active' : ''} onClick={() => setTab('whatsapp')} data-testid="templates-tab-whatsapp">WhatsApp</button>
      <button type="button" className={tab === 'replies' ? 'is-active' : ''} onClick={() => setTab('replies')} data-testid="templates-tab-replies">Saved Replies</button>
    </div>

    {tab === 'canned' && <CannedPage />}
    {tab === 'replies' && <SavedRepliesSection />}

    {tab !== 'canned' && tab !== 'replies' && (
    <>
    <div className="ccx-channels__toolbar" style={{ display: tab === 'templates' ? 'flex' : 'none' }}>
      <Button label="New template" icon={<PlusIcon />} variant="primary" onClick={openCreate} data-testid="templates-new" />
    </div>

    {loading ? (
      <div className="ccx-channels__state" data-testid="templates-loading">Loading templates…</div>
    ) : error ? (
      <div className="ccx-channels__state ccx-channels__state--error" data-testid="templates-error">
        {error}
        <Button label="Retry" variant="ghost" onClick={() => void load()} />
      </div>
    ) : (
      <div className="ccx-templates__grid" data-testid="templates-groups" style={{ display: tab === 'templates' ? 'grid' : 'none' }}>
        {templates.map((t) => (
          <div className="ccx-templates__card" key={t.id} data-testid="templates-row">
            <div className="ccx-templates__card-head">
              <span className="ccx-templates__name">{t.name}</span>
              <span className="ccx-templates__row-actions">
                <Button label={`Edit ${t.name}`} isIconOnly variant="ghost" icon={<PencilIcon />} onClick={() => openEdit(t)} data-testid={`templates-edit-${t.id}`} />
                <Button label={`Delete ${t.name}`} isIconOnly variant="ghost" icon={<TrashIcon />} onClick={() => setDeleting(t)} data-testid={`templates-delete-${t.id}`} />
              </span>
            </div>
            <div className="ccx-templates__card-body">{previewText(t.body)}</div>
            <div className="ccx-templates__card-actions">
              <span className={`ccx-templates__platform ccx-templates__platform--${t.platform}`}>{t.category || 'General'}</span>
              <Button label={`Use ${t.name}`} variant="primary" size="sm" onClick={() => void applyTemplate(t)} data-testid={`templates-use-${t.id}`} />
            </div>
          </div>
        ))}
        {templates.length === 0 && (
          <div className="ccx-channels__state" data-testid="templates-empty">
            No templates yet — create your first one for replies, broadcasts and canned responses.
          </div>
        )}
      </div>
    )}

    {/* ── WhatsApp templates (Meta Cloud API) ─────────────────────────── */}
    <div className="ccx-templates__wa" data-testid="templates-wa-section" style={{ display: tab === 'whatsapp' ? 'block' : 'none' }}>
      <div className="ccx-templates__wa-head">
        <h2 className="ccx-templates__wa-title">WhatsApp templates (Meta)</h2>
        <p className="ccx-channels__cred-desc">
          Create template messages for conversations outside the 24-hour reply window. Submissions go to Meta for review — the approval status below updates straight from Meta, so you never need to visit Meta Business Manager.
        </p>
      </div>
      {waChannels.length === 0 ? (
        <div className="ccx-channels__state" data-testid="templates-wa-nochannel">
          Connect a WhatsApp channel in Channels to manage its templates here.
        </div>
      ) : (
        <>
          <div className="ccx-templates__wa-toolbar">
            <div className="ccx-channels__search">
              <select
                className="ccx-templates__wa-select"
                value={waChannelId}
                onChange={(e) => setWaChannelId(e.target.value)}
                data-testid="templates-wa-channel"
              >
                {waChannels.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="ccx-templates__row-actions">
              <Button
                label={waSyncing ? 'Syncing…' : 'Sync from Meta'}
                variant="ghost"
                isDisabled={waSyncing || !waChannelId}
                onClick={() => void syncWa()}
                data-testid="templates-wa-sync"
              />
              <Button
                label="New WhatsApp template"
                icon={<PlusIcon />}
                variant="primary"
                onClick={() => setWaEditorOpen(true)}
                data-testid="templates-wa-new"
              />
            </div>
          </div>
          {waLoading ? (
            <div className="ccx-channels__state" data-testid="templates-wa-loading">Loading templates from Meta…</div>
          ) : waError ? (
            <div className="ccx-channels__state ccx-channels__state--error" data-testid="templates-wa-error">
              {waError}
              <Button label="Retry" variant="ghost" onClick={() => void loadWaTemplates(waChannelId)} />
            </div>
          ) : waTemplates.length === 0 ? (
            <div className="ccx-channels__state" data-testid="templates-wa-empty">
              No WhatsApp templates on this number yet — create one and Meta will review it.
            </div>
          ) : (
            <div className="ccx-templates__list" data-testid="templates-wa-list">
              {waTemplates.map((t) => (
                <div className="ccx-templates__row" key={t.id} data-testid="templates-wa-row">
                  <div className="ccx-templates__row-main">
                    <div className="ccx-templates__wa-rowhead">
                      <span className="ccx-templates__name">{t.name}</span>
                      <span className={`ccx-templates__wa-status ccx-templates__wa-status--${WA_STATUS_CLASS[t.status] ?? 'pending'}`} data-testid={`templates-wa-status-${t.name}`}>
                        {t.status}
                      </span>
                    </div>
                    <span className="ccx-templates__body-preview" data-testid={`templates-wa-preview-${t.name}`}>
                      {previewText(waBodyText(t))}
                    </span>
                    <span className="ccx-templates__wa-meta">
                      {t.category || '—'} · {t.language || '—'}
                    </span>
                  </div>
                  <span className="ccx-labels__row-actions">
                    <Button
                      label={`Delete ${t.name}`}
                      isIconOnly
                      variant="ghost"
                      icon={<TrashIcon />}
                      onClick={() => setWaDeleting(t)}
                      data-testid={`templates-wa-delete-${t.name}`}
                    />
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>

    </>
    )}

    {/* ── Message template editor ─────────────────────────────────────── */}
    <Dialog isOpen={editorOpen} onOpenChange={setEditorOpen} width={640}>
      <Layout
        header={<DialogHeader title={editingId ? 'Edit template' : 'New template'} onOpenChange={setEditorOpen} />}
        content={
          <LayoutContent>
            <div className="ccx-templates__editor">
              <div className="ccx-templates__editor-row">
                <TextInput autoComplete="off" label="Template name" value={draftName} onChange={setDraftName} data-testid="templates-name-input" />
                <TextInput autoComplete="off" label="Category" value={draftCategory} onChange={setDraftCategory} data-testid="templates-category-input" />
              </div>
              <div className="ccx-templates__editor-row">
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Platform</span>
                  <select
                    className="ccx-templates__wa-select"
                    value={draftPlatform}
                    onChange={(e) => setDraftPlatform(e.target.value)}
                    data-testid="templates-platform-input"
                  >
                    {PLATFORMS.map((p) => (
                      <option key={p.value} value={p.value}>{p.label}</option>
                    ))}
                  </select>
                </label>
                {draftPlatform === 'email' && (
                  <TextInput autoComplete="off" label="Email subject" value={draftSubject} onChange={setDraftSubject} data-testid="templates-subject-input" />
                )}
              </div>
              <div className="ccx-templates__field">
                <span className="ccx-templates__field-label">Body — click a token to insert</span>
                <TextArea
                  label=""
                  value={draftBody}
                  onChange={(v) => setDraftBody(v)}
                  data-testid="templates-body-input"
                />
              </div>
              <div className="ccx-templates__tokens" data-testid="templates-token-tray">
                {TOKEN_GROUPS.map((g) => (
                  <div className="ccx-templates__tokens-group" key={g.group}>
                    <span className="ccx-templates__tokens-group-label">{g.group}</span>
                    <span className="ccx-templates__tokens-chips">
                      {g.tokens.map((tk) => (
                        <button
                          key={tk}
                          type="button"
                          className="ccx-templates__token-chip"
                          onClick={() => insertToken(tk)}
                          data-testid={`templates-token-${tk}`}
                        >
                          {`{{${tk}}}`}
                        </button>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
              <div className="ccx-channels__cred-actions">
                <Button label="Cancel" variant="ghost" onClick={() => setEditorOpen(false)} />
                <Button label={editingId ? 'Save' : 'Create'} variant="primary" isDisabled={saving} onClick={() => void save()} data-testid="templates-save" />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>

    <Dialog isOpen={deleting != null} onOpenChange={(o) => !o && setDeleting(null)}>
      <Layout
        header={<DialogHeader title={`Delete ${deleting?.name ?? 'template'}?`} onOpenChange={() => setDeleting(null)} />}
        content={
          <LayoutContent>
            <div className="ccx-channels__dialog-body">
              <p className="ccx-channels__cred-desc">
                This removes the template. Campaigns that already used it keep their sent content.
              </p>
              <div className="ccx-channels__cred-actions">
                <Button label="Cancel" variant="ghost" onClick={() => setDeleting(null)} />
                <Button label="Delete" variant="destructive" onClick={() => void destroy()} data-testid="templates-delete-confirm" />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>

    {/* ── WhatsApp template editor ────────────────────────────────────── */}
    <Dialog isOpen={waEditorOpen} onOpenChange={setWaEditorOpen} width={560}>
      <Layout
        header={<DialogHeader title="New WhatsApp template" onOpenChange={setWaEditorOpen} />}
        content={
          <LayoutContent>
            <div className="ccx-templates__editor">
              <p className="ccx-channels__cred-desc">Meta reviews every template. Use `{'{{1}}'}`-style placeholders for variables.</p>
              <div className="ccx-templates__editor-row">
                <TextInput autoComplete="off" label="Template name" value={waName} onChange={setWaName} data-testid="templates-wa-name-input" />
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Category</span>
                  <select className="ccx-templates__wa-select" value={waCategory} onChange={(e) => setWaCategory(e.target.value)} data-testid="templates-wa-category-input">
                    {WA_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </label>
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Language</span>
                  <select className="ccx-templates__wa-select" value={waLanguage} onChange={(e) => setWaLanguage(e.target.value)} data-testid="templates-wa-language-input">
                    {WA_LANGUAGES.map((l) => <option key={l} value={l}>{l}</option>)}
                  </select>
                </label>
              </div>
              <TextInput autoComplete="off" label="Header (optional)" value={waHeader} onChange={setWaHeader} data-testid="templates-wa-header-input" />
              <div className="ccx-templates__field">
                <span className="ccx-templates__field-label">Body</span>
                <TextArea label="" value={waBody} onChange={(v) => setWaBody(v)} data-testid="templates-wa-body-input" />
              </div>
              <TextInput autoComplete="off" label="Footer (optional)" value={waFooter} onChange={setWaFooter} data-testid="templates-wa-footer-input" />
              <div className="ccx-channels__cred-actions">
                <Button label="Cancel" variant="ghost" onClick={() => setWaEditorOpen(false)} />
                <Button label="Submit to Meta" variant="primary" isDisabled={waSaving} onClick={() => void saveWa()} data-testid="templates-wa-save" />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>

    <Dialog isOpen={waDeleting != null} onOpenChange={(o) => !o && setWaDeleting(null)}>
      <Layout
        header={<DialogHeader title={`Delete ${waDeleting?.name ?? 'template'}?`} onOpenChange={() => setWaDeleting(null)} />}
        content={
          <LayoutContent>
            <div className="ccx-channels__dialog-body">
              <p className="ccx-channels__cred-desc">
                This removes the template from Meta. It can no longer be used to start new conversations.
              </p>
              <div className="ccx-channels__cred-actions">
                <Button label="Cancel" variant="ghost" onClick={() => setWaDeleting(null)} />
                <Button label="Delete" variant="destructive" onClick={() => void destroyWa()} data-testid="templates-wa-delete-confirm" />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>
  </div>
  );
}


/* ── Saved replies (macros): reply text + actions, incl. resolve → CSAT ── */
function SavedRepliesSection() {
  const toast = useToast();
  const [macros, setMacros] = useState<Array<{ id: string; name: string; replyBody: string; actions: Array<Record<string, unknown>> }>>([]);
  const [labels, setLabels] = useState<Array<{ id: string; name: string }>>([]);
  const [name, setName] = useState('');
  const [reply, setReply] = useState('');
  const [resolve, setResolve] = useState(false);
  const [priority, setPriority] = useState('');
  const [labelId, setLabelId] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [{ macros: rows }, lbl] = await Promise.all([api.listMacros(), api.listLabels()]);
      setMacros(rows ?? []);
      setLabels(lbl.labels ?? []);
    } catch { /* empty */ }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const create = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      const actions: Array<Record<string, unknown>> = [];
      if (resolve) actions.push({ type: 'resolve' });
      if (priority) actions.push({ type: 'priority', priority });
      if (labelId) actions.push({ type: 'label', labelId });
      await api.createMacro({ name: name.trim(), replyBody: reply, actions });
      toast({ body: 'Saved reply created' });
      setName(''); setReply(''); setResolve(false); setPriority(''); setLabelId('');
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not create saved reply', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const destroy = async (id: string) => {
    try {
      await api.deleteMacro(id);
      toast({ body: 'Saved reply deleted' });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not delete', type: 'error' });
    }
  };

  const actionSummary = (m: { actions: Array<Record<string, unknown>> }) =>
    (m.actions ?? []).map((a) => {
      if (a.type === 'resolve') return 'Resolve (+CSAT survey)';
      if (a.type === 'priority') return `Priority: ${String(a.priority ?? '')}`;
      if (a.type === 'label') {
        const lbl = labels.find((l) => l.id === a.labelId);
        return `Label: ${lbl?.name ?? 'label'}`;
      }
      if (a.type === 'assign') return 'Assign agent';
      return String(a.type ?? '');
    }).join(' · ');

  return (
    <section data-testid="saved-replies">
      <div className="ccx-templates__editor" style={{ marginBottom: 16 }}>
        <p className="ccx-channels__cred-desc">
          Saved replies drop text into the composer and apply actions (resolve, priority, label) in one click from the contact panel.
          The <strong>Resolve</strong> action also sends the CSAT survey, exactly like resolving manually.
          Plain-text canned responses live under the Canned Responses tab.
        </p>
        <TextInput autoComplete="off" label="Name" value={name} onChange={setName} placeholder="e.g. Refund approved + resolve" data-testid="saved-reply-name" />
        <TextArea label="Reply text (tokens: {{name}}, {{firstName}}, {{email}}, {{phone}})" value={reply} onChange={setReply} rows={3} data-testid="saved-reply-body" />
        <label className="ccx-notifications__pref">
          <input type="checkbox" checked={resolve} onChange={(e) => setResolve(e.target.checked)} data-testid="saved-reply-resolve" />
          <span className="ccx-notifications__pref-text"><strong>Resolve conversation (+ CSAT)</strong><span>Marks the conversation resolved and sends the CSAT survey.</span></span>
        </label>
        <div className="ccx-templates__editor-row">
          <label className="ccx-templates__field">
            <span className="ccx-templates__field-label">Priority</span>
            <select className="ccx-templates__wa-select" value={priority} onChange={(e) => setPriority(e.target.value)} data-testid="saved-reply-priority">
              <option value="">No change</option>
              <option value="low">Low</option>
              <option value="normal">Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </label>
          <label className="ccx-templates__field">
            <span className="ccx-templates__field-label">Label</span>
            <select className="ccx-templates__wa-select" value={labelId} onChange={(e) => setLabelId(e.target.value)} data-testid="saved-reply-label">
              <option value="">No label</option>
              {labels.map((l) => (<option key={l.id} value={l.id}>{l.name}</option>))}
            </select>
          </label>
        </div>
        <div className="ccx-channels__cred-actions">
          <Button label="Create saved reply" variant="primary" isDisabled={saving || !name.trim()} onClick={() => void create()} data-testid="saved-reply-create" />
        </div>
      </div>
      <div className="ccx-templates__list" data-testid="saved-replies-list">
        {macros.length === 0 && <div className="ccx-channels__state">No saved replies yet.</div>}
        {macros.map((m) => (
          <div className="ccx-templates__row" key={m.id} data-testid={`saved-reply-${m.id}`}>
            <div className="ccx-templates__row-main">
              <span className="ccx-templates__name">{m.name}</span>
              <span className="ccx-templates__body-preview">{m.replyBody || '(no reply text)'}</span>
              {actionSummary(m) && <span className="ccx-templates__wa-meta">{actionSummary(m)}</span>}
            </div>
            <span className="ccx-templates__row-actions">
              <Button label={`Delete ${m.name}`} variant="ghost" size="sm" onClick={() => void destroy(m.id)} data-testid={`saved-reply-delete-${m.id}`} />
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

