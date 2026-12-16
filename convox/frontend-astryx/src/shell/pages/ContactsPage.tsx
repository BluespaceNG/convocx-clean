/**
 * Contacts & CRM — the people behind the conversations (Chatwoot/LibreDesk
 * parity). Backed by the real contacts service (/api/contacts): unified
 * people across channels via identities, with manual merge for duplicates,
 * notes, and conversation history. Header follows the standard page pattern:
 * title/description in the left column, actions right, content below.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Dialog, DialogHeader, Layout, LayoutContent, TextArea, TextInput, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import type { ContactDetail, UnifiedContact } from '../../inbox/types';
import { platformIcon } from '../../brand/platformIcons';
import { AppLogo } from '../../brand/AppLogo';
import { platformLabel } from '../../inbox/platformLabels';
import { describeIntegrationRecord, formatRecordAmount } from '../../inbox/integrationRecords';
import { parseContactsCsv, CONTACTS_CSV_TEMPLATE } from '../../inbox/csv';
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

const SearchIcon = () => stroke(<path d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />);

type DupGroup = { matchOn: string; value: string; contacts: Array<{ id: string; name: string; email: string | null; phone: string | null; conversations: number }> };

export interface ContactsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function ContactsPage(_props: ContactsPageProps) {
  const toast = useToast();
  const [contacts, setContacts] = useState<UnifiedContact[]>([]);
  const [duplicates, setDuplicates] = useState<DupGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ContactDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [noteBody, setNoteBody] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [mergeConfirm, setMergeConfirm] = useState<{ group: DupGroup; keepId: string; dropId: string } | null>(null);
  // form state (create/edit share fields)
  const [fName, setFName] = useState('');
  const [fEmail, setFEmail] = useState('');
  const [fPhone, setFPhone] = useState('');
  const [fTitle, setFTitle] = useState('');
  const [fCompany, setFCompany] = useState('');
  const [fLocation, setFLocation] = useState('');
  const [mergeQuery, setMergeQuery] = useState('');
  const [mergeResults, setMergeResults] = useState<UnifiedContact[]>([]);
  const [importing, setImporting] = useState(false);
  const [appEvents, setAppEvents] = useState<Array<{ id: string; provider: string; event_type?: string | null; payload?: string | null; created_at: string; record?: Record<string, unknown> }>>([]);
  const [appLoading, setAppLoading] = useState(false);
  const importRef = useRef<HTMLInputElement | null>(null);

  const downloadTemplate = () => {
    try {
      const blob = new Blob([CONTACTS_CSV_TEMPLATE], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'convocx-contacts-template.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { toast({ body: 'Could not create template', type: 'error' }); }
  };

  const importCsvFile = async (file: File) => {
    setImporting(true);
    try {
      const text = await file.text();
      const rows = parseContactsCsv(text);
      if (rows.length === 0) {
        toast({ body: 'No contacts with an email or phone found in that CSV', type: 'error' });
        return;
      }
      const res = await api.importContacts(rows);
      toast({ body: `Imported ${res.imported} contacts${res.skipped ? ` · ${res.skipped} duplicates/skipped` : ''}. No conversations created — people appear in the inbox only when they message you.` });
      await load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'CSV import failed', type: 'error' });
    } finally {
      setImporting(false);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [{ contacts: rows }, dup] = await Promise.all([
        api.listContacts(search.trim() || undefined),
        api.listContactDuplicates().catch(() => ({ duplicates: [] as DupGroup[] })),
      ]);
      setContacts(rows ?? []);
      setDuplicates(dup.duplicates ?? []);
      if (selectedId && !(rows ?? []).some((c) => c.id === selectedId)) setSelectedId(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load contacts');
    } finally {
      setLoading(false);
    }
  }, [search, selectedId]);

  useEffect(() => {
    const tmr = setTimeout(() => { void load(); }, 250);
    return () => clearTimeout(tmr);
  }, [load]);

  const loadContactApps = useCallback(async (id: string) => {
    setAppLoading(true);
    try {
      const res = await api.contactIntegrationEvents(id);
      setAppEvents(res.events ?? []);
    } catch {
      setAppEvents([]);
    } finally {
      setAppLoading(false);
    }
  }, []);

  const openDetail = useCallback(async (id: string) => {
    setSelectedId(id);
    setDetailLoading(true);
    setAppEvents([]);
    void loadContactApps(id);
    try {
      const res = await api.getContact(id);
      const row = res.contact as unknown as UnifiedContact & { additional_attributes?: Record<string, unknown> };
      const attrs = (row.additional_attributes ?? {}) as Record<string, unknown>;
      setDetail({
        ...row,
        title: (attrs.title as string | undefined) ?? null,
        company: (attrs.company as string | undefined) ?? null,
        location: (row.location as string | undefined) ?? ((attrs.location as string | undefined) ?? null),
        social: (attrs.social as UnifiedContact['social']) ?? {},
        identities: res.identities,
        conversations: res.conversations,
        notes: res.notes,
      });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not load contact', type: 'error' });
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, [toast, loadContactApps]);

  useEffect(() => {
    if (selectedId) void openDetail(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const openThread = (conversationId: string) => {
    try { sessionStorage.setItem('convox_open_conversation', conversationId); } catch { /* ignore */ }
    window.location.hash = '#/inbox';
  };

  const resetForm = () => {
    setFName(''); setFEmail(''); setFPhone(''); setFTitle(''); setFCompany(''); setFLocation('');
  };

  const createContact = async () => {
    if (!fName.trim()) return;
    setSaving(true);
    try {
      const { contact } = await api.createContact({ name: fName.trim(), email: fEmail.trim() || undefined, phone: fPhone.trim() || undefined });
      toast({ body: 'Contact created' });
      setCreateOpen(false);
      resetForm();
      await load();
      if (contact.id) void openDetail(contact.id);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not create contact', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async () => {
    if (!detail) return;
    setSaving(true);
    try {
      await api.updateContact(detail.id, {
        name: fName.trim() || undefined,
        email: fEmail.trim() || null,
        phone: fPhone.trim() || null,
        title: fTitle.trim() || null,
        company: fCompany.trim() || null,
        location: fLocation.trim() || null,
      });
      toast({ body: 'Contact updated' });
      setEditOpen(false);
      await openDetail(detail.id);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not update contact', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const destroy = async () => {
    if (!detail) return;
    setSaving(true);
    try {
      await api.deleteContact(detail.id);
      toast({ body: 'Contact deleted — future messages will recreate the card' });
      setDeleteOpen(false);
      setDetail(null);
      setSelectedId(null);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not delete contact', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const addNote = async () => {
    if (!detail || !noteBody.trim()) return;
    try {
      const res = await api.addContactNote(detail.id, noteBody.trim());
      setDetail((d) => (d ? { ...d, notes: [res.note, ...d.notes] } : d));
      setNoteBody('');
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not add note', type: 'error' });
    }
  };

  const doMerge = async (targetId: string, sourceId: string) => {
    try {
      await api.linkContacts(targetId, sourceId);
      toast({ body: 'Contacts merged — history kept on the surviving record' });
      setMergeConfirm(null);
      setMergeOpen(false);
      await load();
      void openDetail(targetId);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Merge failed', type: 'error' });
    }
  };

  const searchMergeTargets = async (q: string) => {
    setMergeQuery(q);
    if (q.trim().length < 2) { setMergeResults([]); return; }
    try {
      const { contacts: rows } = await api.listContacts(q.trim());
      setMergeResults((rows ?? []).filter((c) => c.id !== detail?.id));
    } catch { setMergeResults([]); }
  };

  return (
    <div className="ccx-contacts ccx-page">
      <div className="ccx-page__header" data-testid="ccx-contacts-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Contacts &amp; CRM</h1>
          <p className="ccx-page__desc">People across every channel — unified by identity, with notes and full conversation history.</p>
        </div>
        <div className="ccx-page__actions">
          <Button label="CSV template" variant="ghost" size="sm" onClick={downloadTemplate} data-testid="contacts-import-template" />
          <Button label={importing ? 'Importing…' : 'Import CSV'} variant="ghost" isDisabled={importing} onClick={() => importRef.current?.click()} data-testid="contacts-import" />
          <input
            ref={importRef}
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            data-testid="contacts-import-input"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importCsvFile(f); }}
          />
          <Button label="Add contact" variant="primary" onClick={() => { resetForm(); setCreateOpen(true); }} data-testid="contacts-add" />
        </div>
      </div>

      {duplicates.length > 0 && (
        <section className="ccx-wssettings__card" data-testid="contacts-duplicates">
          <h2 className="ccx-templates__wa-title">Possible duplicates ({duplicates.length})</h2>
          <p className="ccx-channels__cred-desc">These records share an email or phone. Merge to keep one person with the combined history and channels.</p>
          {duplicates.map((g) => (
            <div key={`${g.matchOn}:${g.value}`} className="ccx-contacts__dup-group" data-testid="contact-dup-group">
              <span className="ccx-channels__cred-desc">Same {g.matchOn}: <strong>{g.value}</strong></span>
              {g.contacts.map((c, idx) => (
                <span key={c.id} className="ccx-contacts__row" data-testid={`contact-dup-${c.id}`}>
                  <span>{c.name} ({c.email || c.phone || 'no email/phone'}) · {c.conversations} conversations</span>
                  {idx > 0 && (
                    <Button
                      label={`Merge into ${g.contacts[0].name}`}
                      variant="ghost"
                      size="sm"
                      onClick={() => setMergeConfirm({ group: g, keepId: g.contacts[0].id, dropId: c.id })}
                      data-testid={`contact-dup-merge-${c.id}`}
                    />
                  )}
                </span>
              ))}
            </div>
          ))}
        </section>
      )}

      <div className="ccx-contacts__body">
      <div className="ccx-contacts__list" data-testid="contacts-list">
        <div className="ccx-contacts__list-head">
          <div className="ccx-channels__search">
            <SearchIcon />
            <input
              placeholder="Search contacts"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="contacts-search"
            />
          </div>
          <span className="ccx-contacts__count" data-testid="contacts-count">{contacts.length}</span>
        </div>
        {loading ? (
          <div className="ccx-channels__state" data-testid="contacts-loading">Loading contacts…</div>
        ) : error ? (
          <div className="ccx-channels__state ccx-channels__state--error" data-testid="contacts-error">
            {error}
            <Button label="Retry" variant="ghost" onClick={() => void load()} />
          </div>
        ) : contacts.length === 0 ? (
          <div className="ccx-channels__state" data-testid="contacts-empty">No contacts yet — people appear here as they message you, or add one manually.</div>
        ) : (
          <div className="ccx-contacts__rows">
            {contacts.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`ccx-contacts__row${c.id === selectedId ? ' is-active' : ''}`}
                onClick={() => setSelectedId(c.id)}
                data-testid={`contacts-row-${c.id}`}
              >
                <span className="ccx-contacts__avatar" aria-hidden="true">{(c.name || '?').charAt(0).toUpperCase()}</span>
                <span className="ccx-contacts__row-body">
                  <span className="ccx-contacts__row-name">{c.name}</span>
                  <span className="ccx-contacts__row-sub">
                    {c.email || c.phone || `${c.conversations} conversation${c.conversations === 1 ? '' : 's'}`}
                  </span>
                </span>
                <span className="ccx-contacts__row-channels">
                  {(c.channels ?? []).slice(0, 3).map((ch) => (
                    <span key={ch} className="ccx-contacts__channel-dot" style={{ color: platformIcon(ch).color }} title={ch}>
                      {platformIcon(ch).icon}
                    </span>
                  ))}
                </span>
                <span className="ccx-contacts__row-count">{c.conversations}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="ccx-contacts__detail" data-testid="contacts-detail">
        {detailLoading ? (
          <div className="ccx-channels__state">Loading contact…</div>
        ) : detail ? (
          <>
            <div className="ccx-contacts__detail-head">
              <span className="ccx-contacts__avatar ccx-contacts__avatar--lg" aria-hidden="true">
                {(detail.name || '?').charAt(0).toUpperCase()}
              </span>
              <div>
                <h3 className="ccx-contacts__detail-name">{detail.name}</h3>
                <div className="ccx-contacts__detail-sub">
                  {(detail.title || detail.company) && <span>{[detail.title, detail.company].filter(Boolean).join(' · ')}</span>}
                  {detail.email && <span>{detail.email}</span>}
                  {detail.phone && <span>{detail.phone}</span>}
                  {detail.location && <span>{detail.location}</span>}
                </div>
              </div>
            </div>

            <div className="ccx-contacts__detail-actions">
              <Button label="Edit" variant="ghost" size="sm" onClick={() => {
                setFName(detail.name ?? ''); setFEmail(detail.email ?? ''); setFPhone(detail.phone ?? '');
                setFTitle(detail.title ?? ''); setFCompany(detail.company ?? ''); setFLocation(detail.location ?? '');
                setEditOpen(true);
              }} data-testid="contacts-edit" />
              <Button label="Merge into…" variant="ghost" size="sm" onClick={() => { setMergeQuery(''); setMergeResults([]); setMergeOpen(true); }} data-testid="contacts-merge" />
              <Button label="Delete" variant="ghost" size="sm" onClick={() => setDeleteOpen(true)} data-testid="contacts-delete" />
            </div>

            <div className="ccx-services__card">
              <h4 className="ccx-services__card-title">Channels ({detail.identities.length})</h4>
              <div className="ccx-contacts__channels">
                {detail.identities.length === 0 && <div className="ccx-contacts__empty">No linked channels yet.</div>}
                {detail.identities.map((idn, i) => (
                  <span className="ccx-contacts__channel-chip" key={`${idn.channel_id}-${idn.source_id}-${i}`}>
                    <span className="ccx-contacts__channel-dot" style={{ color: platformIcon(idn.channel_platform ?? idn.provider).color }}>
                      {platformIcon(idn.channel_platform ?? idn.provider).icon}
                    </span>
                    {platformLabel(idn.channel_platform ?? idn.provider)}{idn.handle ? ` · @${idn.handle}` : ''}
                  </span>
                ))}
              </div>
            </div>

            <div className="ccx-contacts__history" data-testid="contacts-app-records">
              <div className="ccx-contacts__app-head">
                <h4 className="ccx-services__card-title">Connected app records</h4>
                <Button label="Refresh" variant="ghost" size="sm" onClick={() => void loadContactApps(detail.id)} data-testid="contacts-app-refresh" />
              </div>
              <p className="ccx-channels__cred-desc">
                Orders, line-item products and payments from connected apps (WooCommerce, Shopify, Paystack, Flutterwave,
                Monnify, Bachs, Paddle, Stripe …) matched to this person by email or phone — the same records shown in
                the conversation Business context panel.
              </p>
              {appLoading ? (
                <div className="ccx-contacts__empty">Loading app records…</div>
              ) : appEvents.length === 0 ? (
                <div className="ccx-contacts__empty" data-testid="contacts-app-empty">No connected-app records linked to this contact yet.</div>
              ) : (
                appEvents.map((ev) => {
                  const rec = describeIntegrationRecord(ev);
                  const amount = formatRecordAmount(rec);
                  return (
                    <div key={ev.id} className="ccx-app-record" data-testid="contacts-app-record">
                      <div className="ccx-app-record__head">
                        <AppLogo id={rec.provider} size={26} label={rec.provider} />
                        <div className="ccx-app-record__titles">
                          <div className="ccx-app-record__title">{rec.title}</div>
                          <div className="ccx-app-record__meta">
                            {amount && <span className="ccx-app-record__amount">{amount}</span>}
                            {rec.status && <span className={`ccx-app-record__status${/fail|cancel|expire|refund|declin/i.test(rec.status) ? ' is-bad' : /success|paid|complete|settle|deliver/i.test(rec.status) ? ' is-good' : ''}`}>{rec.status}</span>}
                            {rec.reference && <span>#{rec.reference}</span>}
                          </div>
                        </div>
                      </div>
                      {rec.detail && <div className="ccx-app-record__detail">{rec.detail}</div>}
                      {rec.items.length > 0 && (
                        <ul className="ccx-app-record__items">
                          {rec.items.map((item, i) => (
                            <li key={i}>
                              <span>{item.name}</span>
                              {(item.quantity ?? 1) > 1 && <span className="ccx-app-record__qty">×{item.quantity}</span>}
                              {item.price && <span className="ccx-app-record__qty">{item.price}</span>}
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="ccx-channels__cred-desc">{new Date(ev.created_at).toLocaleString()}</div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="ccx-contacts__history">
              <h4 className="ccx-services__card-title">Conversations</h4>
              {detail.conversations.length === 0 && <div className="ccx-contacts__empty">No conversations yet.</div>}
              {detail.conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="ccx-contacts__conv"
                  onClick={() => openThread(c.id)}
                  data-testid={`contacts-conv-${c.id}`}
                >
                  <span className="ccx-contacts__conv-subject">{c.subject || '(no subject)'}</span>
                  <span className="ccx-contacts__conv-meta">
                    {platformLabel(c.channel_platform || c.channel_name || '')} · {c.status} · {c.last_message_at ? new Date(c.last_message_at).toLocaleDateString() : '—'}
                  </span>
                </button>
              ))}
            </div>

            <div className="ccx-contacts__history">
              <h4 className="ccx-services__card-title">Notes</h4>
              <div className="ccx-contact__note-form">
                <TextArea label="" value={noteBody} onChange={setNoteBody} placeholder="Internal note — never sent" rows={3} data-testid="contacts-note-input" />
                <Button label="Add note" variant="primary" size="sm" isDisabled={!noteBody.trim()} onClick={() => void addNote()} data-testid="contacts-note-add" />
              </div>
              {detail.notes.map((n) => (
                <div className="ccx-contact__note" key={n.id}>
                  <div className="ccx-contact__note-body">{n.body}</div>
                  <div className="ccx-contact__note-meta">{new Date(n.created_at).toLocaleString()}</div>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="ccx-contacts__detail-empty" data-testid="contacts-detail-empty">
            Select a contact from the list.
          </div>
        )}
      </div>
      </div>

      <Dialog isOpen={createOpen} onOpenChange={setCreateOpen} width={480}>
        <Layout
          header={<DialogHeader title="Add contact" onOpenChange={() => setCreateOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <TextInput autoComplete="off" label="Full name *" value={fName} onChange={setFName} data-testid="contacts-create-name" />
                <TextInput autoComplete="off" label="Email" value={fEmail} onChange={setFEmail} data-testid="contacts-create-email" />
                <TextInput autoComplete="off" label="Phone" value={fPhone} onChange={setFPhone} data-testid="contacts-create-phone" />
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setCreateOpen(false)} />
                  <Button label="Create contact" variant="primary" isDisabled={saving || !fName.trim()} onClick={() => void createContact()} data-testid="contacts-create-save" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      <Dialog isOpen={editOpen} onOpenChange={setEditOpen} width={520}>
        <Layout
          header={<DialogHeader title="Edit contact" onOpenChange={() => setEditOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <TextInput autoComplete="off" label="Full name" value={fName} onChange={setFName} data-testid="contacts-edit-name" />
                <TextInput autoComplete="off" label="Email" value={fEmail} onChange={setFEmail} data-testid="contacts-edit-email" />
                <TextInput autoComplete="off" label="Phone" value={fPhone} onChange={setFPhone} data-testid="contacts-edit-phone" />
                <TextInput autoComplete="off" label="Job title" value={fTitle} onChange={setFTitle} />
                <TextInput autoComplete="off" label="Company" value={fCompany} onChange={setFCompany} />
                <TextInput autoComplete="off" label="Location" value={fLocation} onChange={setFLocation} placeholder="City, Country (or discovered from visitor IP)" />
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setEditOpen(false)} />
                  <Button label="Save changes" variant="primary" isDisabled={saving} onClick={() => void saveEdit()} data-testid="contacts-edit-save" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      <Dialog isOpen={mergeOpen} onOpenChange={setMergeOpen} width={520}>
        <Layout
          header={<DialogHeader title="Merge into another contact" onOpenChange={() => setMergeOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <p className="ccx-channels__cred-desc">Search for the surviving record — identities, conversations and notes move to it; this record is removed.</p>
                <TextInput autoComplete="off" label="Search contacts" value={mergeQuery} onChange={(v) => void searchMergeTargets(v)} data-testid="contacts-merge-search" />
                {mergeResults.map((c) => (
                  <div className="ccx-contacts__row" key={c.id}>
                    <span>{c.name} ({c.email || c.phone || 'no email/phone'})</span>
                    <Button label="Merge into this" variant="primary" size="sm" onClick={() => detail && void doMerge(c.id, detail.id)} data-testid={`contacts-merge-into-${c.id}`} />
                  </div>
                ))}
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      <Dialog isOpen={mergeConfirm != null} onOpenChange={(o) => !o && setMergeConfirm(null)}>
        <Layout
          header={<DialogHeader title="Merge duplicates?" onOpenChange={() => setMergeConfirm(null)} />}
          content={
            <LayoutContent>
              <div className="ccx-channels__dialog-body">
                <p className="ccx-channels__cred-desc">The duplicate record will be merged into the first one — channels, conversations and notes are kept.</p>
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setMergeConfirm(null)} />
                  <Button label="Merge contacts" variant="primary" onClick={() => mergeConfirm && void doMerge(mergeConfirm.keepId, mergeConfirm.dropId)} data-testid="contacts-dup-merge-confirm" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      <Dialog isOpen={deleteOpen} onOpenChange={setDeleteOpen}>
        <Layout
          header={<DialogHeader title={`Delete ${detail?.name ?? 'contact'}?`} onOpenChange={() => setDeleteOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-channels__dialog-body">
                <p className="ccx-channels__cred-desc">This removes the CRM card and its notes. Future messages from this person recreate the card automatically.</p>
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setDeleteOpen(false)} />
                  <Button label="Delete contact" variant="destructive" isDisabled={saving} onClick={() => void destroy()} data-testid="contacts-delete-confirm" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>
    </div>
  );
}
