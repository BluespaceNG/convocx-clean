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
import type { Company, CompanyContact, ContactDetail, UnifiedContact } from '../../inbox/types';
import { platformIcon } from '../../brand/platformIcons';
import { AppLogo } from '../../brand/AppLogo';
import { platformLabel } from '../../inbox/platformLabels';
import { describeIntegrationRecord, formatRecordAmount } from '../../inbox/integrationRecords';
import { parseContactsCsv, CONTACTS_CSV_TEMPLATE } from '../../inbox/csv';
import { formatLocation } from '../../inbox/location';
import { uiIcon } from '../../brand/uiIcons';
import { PageHeader, DialogActions } from '../ui';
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

const SOCIAL_FIELDS: Array<{ key: keyof NonNullable<UnifiedContact['social']>; label: string }> = [
  { key: 'website', label: 'Website' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'facebook', label: 'Facebook' },
  { key: 'twitter', label: 'X / Twitter' },
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'github', label: 'GitHub' },
];

function socialHref(key: keyof NonNullable<UnifiedContact['social']>, raw: string): string {
  const value = raw.trim();
  if (/^https?:\/\//i.test(value)) return value;
  if (key === 'instagram' && value.startsWith('@')) return `https://instagram.com/${value.slice(1)}`;
  return `https://${value.replace(/^\/+/, '')}`;
}

function PreviewCard({
  title, count, action, description, testId, children, className,
}: {
  title: string;
  count?: number | null;
  action?: React.ReactNode;
  description?: React.ReactNode;
  testId?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`ccx-contact-preview__card${className ? ` ${className}` : ''}`} data-testid={testId}>
      <div className="ccx-contact-preview__card-head">
        <div className="ccx-contact-preview__card-title-row">
          <h4 className="ccx-contact-preview__card-title">{title}</h4>
          {count != null && <span className="ccx-contact-preview__count">{count}</span>}
        </div>
        {action && <div className="ccx-contact-preview__card-action">{action}</div>}
      </div>
      {description && <p className="ccx-contact-preview__card-desc">{description}</p>}
      <div className="ccx-contact-preview__card-body">{children}</div>
    </section>
  );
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
  const [fCompanyRole, setFCompanyRole] = useState<'staff' | 'customer'>('customer');
  const [tab, setTab] = useState<'contacts' | 'companies'>('contacts');
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companiesLoading, setCompaniesLoading] = useState(false);
  const [companySearch, setCompanySearch] = useState('');
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null);
  const [companyDetail, setCompanyDetail] = useState<Company | null>(null);
  const [companyContacts, setCompanyContacts] = useState<CompanyContact[]>([]);
  const [companyDetailLoading, setCompanyDetailLoading] = useState(false);
  const [companyFormOpen, setCompanyFormOpen] = useState(false);
  const [companyEditingId, setCompanyEditingId] = useState<string | null>(null);
  const [companyForm, setCompanyForm] = useState({ name: '', domain: '', website: '', email: '', phone: '', industry: '', address: '', notes: '' });
  const [companyLinkOpen, setCompanyLinkOpen] = useState(false);
  const [companyLinkQuery, setCompanyLinkQuery] = useState('');
  const [companyLinkResults, setCompanyLinkResults] = useState<UnifiedContact[]>([]);
  const [companyLinkRole, setCompanyLinkRole] = useState<'staff' | 'customer'>('customer');
  const [companyDeleteOpen, setCompanyDeleteOpen] = useState(false);
  const [mergeQuery, setMergeQuery] = useState('');
  const [mergeResults, setMergeResults] = useState<UnifiedContact[]>([]);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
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

  const exportCsv = async () => {
    setExporting(true);
    try {
      const filename = await api.exportContactsCsv(search);
      toast({ body: `Exported ${filename}` });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'CSV export failed', type: 'error' });
    } finally {
      setExporting(false);
    }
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
        company_id: (row.company_id as string | null | undefined) ?? null,
        company_role: (row.company_role as string | undefined) ?? 'customer',
        location: formatLocation((row.location as string | undefined) ?? (attrs.location as string | undefined)) || null,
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
    setFCompanyRole('customer');
  };

  const createContact = async () => {
    if (!fName.trim()) return;
    setSaving(true);
    try {
      const { contact } = await api.createContact({
        name: fName.trim(),
        email: fEmail.trim() || undefined,
        phone: fPhone.trim() || undefined,
        company: fCompany.trim() || undefined,
        companyRole: fCompany.trim() ? fCompanyRole : undefined,
      });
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
        companyRole: fCompanyRole,
        location: formatLocation(fLocation) || null,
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

  // ── CRM companies ───────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      setCompaniesLoading(true);
      api.listCompanies(tab === 'companies' ? (companySearch.trim() || undefined) : undefined)
        .then((r) => { if (!cancelled) setCompanies(r.companies ?? []); })
        .catch(() => { /* company list is non-fatal */ })
        .finally(() => { if (!cancelled) setCompaniesLoading(false); });
    }, tab === 'companies' ? 200 : 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [tab, companySearch]);

  useEffect(() => {
    if (!companyLinkOpen) return;
    const q = companyLinkQuery.trim();
    const timer = setTimeout(() => {
      api.listContacts(q || undefined)
        .then((r) => setCompanyLinkResults((r.contacts ?? []).filter((c) => !companyContacts.some((x) => x.id === c.id))))
        .catch(() => setCompanyLinkResults([]));
    }, 200);
    return () => clearTimeout(timer);
  }, [companyLinkOpen, companyLinkQuery, companyContacts]);

  const reloadCompanies = async () => {
    try {
      const r = await api.listCompanies(companySearch.trim() || undefined);
      setCompanies(r.companies ?? []);
    } catch { /* keep current list */ }
  };

  const openCompanyDetail = async (id: string) => {
    setSelectedCompanyId(id);
    setCompanyDetailLoading(true);
    try {
      const res = await api.getCompany(id);
      setCompanyDetail(res.company);
      setCompanyContacts(res.contacts ?? []);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not load company', type: 'error' });
      setCompanyDetail(null);
      setCompanyContacts([]);
    } finally {
      setCompanyDetailLoading(false);
    }
  };

  // Deep links from global search: ?contact=<id>, ?tab=companies&company=<id>.
  useEffect(() => {
    const apply = () => {
      const hash = window.location.hash;
      const queryIndex = hash.indexOf('?');
      if (queryIndex < 0) return;
      const params = new URLSearchParams(hash.slice(queryIndex + 1));
      const tabParam = params.get('tab');
      const contactId = params.get('contact');
      const companyId = params.get('company');
      if (tabParam === 'companies' || companyId) setTab('companies');
      if (contactId) {
        setTab('contacts');
        setSelectedId(contactId);
      }
      if (companyId) void openCompanyDetail(companyId);
    };
    apply();
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openCompanyCreate = () => {
    setCompanyEditingId(null);
    setCompanyForm({ name: '', domain: '', website: '', email: '', phone: '', industry: '', address: '', notes: '' });
    setCompanyFormOpen(true);
  };

  const openCompanyEdit = (co: Company) => {
    setCompanyEditingId(co.id);
    setCompanyForm({
      name: co.name ?? '', domain: co.domain ?? '', website: co.website ?? '', email: co.email ?? '',
      phone: co.phone ?? '', industry: co.industry ?? '', address: co.address ?? '', notes: co.notes ?? '',
    });
    setCompanyFormOpen(true);
  };

  const saveCompany = async () => {
    if (!companyForm.name.trim()) return;
    setSaving(true);
    try {
      const payload = {
        name: companyForm.name.trim(),
        domain: companyForm.domain.trim() || null,
        website: companyForm.website.trim() || null,
        email: companyForm.email.trim() || null,
        phone: companyForm.phone.trim() || null,
        industry: companyForm.industry.trim() || null,
        address: companyForm.address.trim() || null,
        notes: companyForm.notes.trim() || null,
      };
      let savedId = companyEditingId;
      if (companyEditingId) {
        await api.updateCompany(companyEditingId, payload);
        toast({ body: 'Company updated' });
      } else {
        const res = await api.createCompany(payload);
        savedId = res.company.id;
        toast({ body: 'Company created' });
      }
      setCompanyFormOpen(false);
      await reloadCompanies();
      if (savedId) await openCompanyDetail(savedId);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save company', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const deleteCompany = async () => {
    if (!companyDetail) return;
    setSaving(true);
    try {
      await api.deleteCompany(companyDetail.id);
      toast({ body: 'Company deleted — linked contacts kept' });
      setCompanyDeleteOpen(false);
      setCompanyDetail(null);
      setSelectedCompanyId(null);
      setCompanyContacts([]);
      await reloadCompanies();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not delete company', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const linkCompanyContact = async (contactId: string) => {
    if (!companyDetail) return;
    try {
      await api.linkCompanyContact(companyDetail.id, contactId, companyLinkRole);
      toast({ body: `Contact linked as ${companyLinkRole}` });
      setCompanyLinkOpen(false);
      await openCompanyDetail(companyDetail.id);
      await reloadCompanies();
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not link contact', type: 'error' });
    }
  };

  const unlinkCompanyContact = async (contactId: string) => {
    if (!companyDetail) return;
    try {
      await api.unlinkCompanyContact(companyDetail.id, contactId);
      toast({ body: 'Contact unlinked from company' });
      await openCompanyDetail(companyDetail.id);
      await reloadCompanies();
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not unlink contact', type: 'error' });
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
      <PageHeader
        title="Contacts & CRM"
        description="People across every channel — unified by identity, with notes and full conversation history."
        testId="ccx-contacts-page-header"
        actions={
          tab === 'contacts' ? (
            <>
              <Button label="CSV template" variant="ghost" size="sm" onClick={downloadTemplate} data-testid="contacts-import-template" />
              <Button label={exporting ? 'Exporting…' : 'Export CSV'} variant="ghost" size="sm" isDisabled={exporting} onClick={() => void exportCsv()} data-testid="contacts-export" />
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
            </>
          ) : (
            <Button label="Add company" variant="primary" onClick={openCompanyCreate} data-testid="companies-add" />
          )
        }
      />

      <div className="ccx-contacts__tabs" role="tablist" aria-label="CRM views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'contacts'}
          className={`ccx-contacts__tab${tab === 'contacts' ? ' is-active' : ''}`}
          onClick={() => setTab('contacts')}
          data-testid="contacts-tab-contacts"
        >
          People <span className="ccx-contacts__count">{contacts.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'companies'}
          className={`ccx-contacts__tab${tab === 'companies' ? ' is-active' : ''}`}
          onClick={() => setTab('companies')}
          data-testid="contacts-tab-companies"
        >
          Companies <span className="ccx-contacts__count">{companies.length}</span>
        </button>
      </div>

      {tab === 'contacts' && duplicates.length > 0 && (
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

      {tab === 'contacts' ? (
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
          <div className="ccx-contact-preview" data-testid="contact-preview">
            <header className="ccx-contact-preview__hero" data-testid="contact-preview-hero">
              <div className="ccx-contact-preview__hero-main">
                <div className="ccx-contact-preview__identity">
                  {detail.avatar_url ? (
                    <img className="ccx-contact-preview__avatar ccx-contact-preview__avatar--img" src={detail.avatar_url} alt="" />
                  ) : (
                    <span className="ccx-contact-preview__avatar" aria-hidden="true">
                      {(detail.name || '?').charAt(0).toUpperCase()}
                    </span>
                  )}
                  <div className="ccx-contact-preview__identity-text">
                    <div className="ccx-contact-preview__eyebrow">
                      <span>Contact</span>
                      <span className={`ccx-companies__role ccx-companies__role--${detail.company_role === 'staff' ? 'staff' : 'customer'}`}>
                        {detail.company_role === 'staff' ? 'Staff' : 'Customer'}
                      </span>
                    </div>
                    <h2 className="ccx-contact-preview__name">{detail.name}</h2>
                    <p className={`ccx-contact-preview__headline${detail.title || detail.company ? '' : ' is-muted'}`}>
                      {detail.title || detail.company
                        ? [detail.title, detail.company].filter(Boolean).join(' · ')
                        : 'No job title or company yet'}
                    </p>
                    <div className="ccx-contact-preview__quick">
                      <span className="ccx-contact-preview__quick-chip">
                        <strong>{detail.identities.length}</strong> channel{detail.identities.length === 1 ? '' : 's'}
                      </span>
                      <span className="ccx-contact-preview__quick-chip">
                        <strong>{detail.conversations.length}</strong> conversation{detail.conversations.length === 1 ? '' : 's'}
                      </span>
                      <span className="ccx-contact-preview__quick-chip">
                        <strong>{detail.notes.length}</strong> note{detail.notes.length === 1 ? '' : 's'}
                      </span>
                      {detail.created_at && (
                        <span className="ccx-contact-preview__quick-chip ccx-contact-preview__quick-chip--muted">
                          Added {new Date(detail.created_at).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="ccx-contacts__detail-actions ccx-contact-preview__actions">
                  <Button label="Edit" variant="ghost" size="sm" icon={uiIcon('edit', 14)} onClick={() => {
                    setFName(detail.name ?? ''); setFEmail(detail.email ?? ''); setFPhone(detail.phone ?? '');
                    setFTitle(detail.title ?? ''); setFCompany(detail.company ?? ''); setFLocation(detail.location ?? '');
                    setFCompanyRole(detail.company_role === 'staff' ? 'staff' : 'customer');
                    setEditOpen(true);
                  }} data-testid="contacts-edit" />
                  <Button label="Merge into…" variant="ghost" size="sm" icon={uiIcon('merge', 14)} onClick={() => { setMergeQuery(''); setMergeResults([]); setMergeOpen(true); }} data-testid="contacts-merge" />
                  <Button label="Delete" variant="ghost" size="sm" icon={uiIcon('trash', 14)} onClick={() => setDeleteOpen(true)} data-testid="contacts-delete" />
                </div>
              </div>
            </header>

            <PreviewCard title="Contact details" testId="contact-details-card">
              <div className="ccx-contact-preview__facts">
                <div className="ccx-contact-fact">
                  <span className="ccx-contact-fact__icon" aria-hidden="true">{uiIcon('mail', 16)}</span>
                  <div className="ccx-contact-fact__body">
                    <span className="ccx-contact-fact__label">Email</span>
                    {detail.email ? (
                      <a className="ccx-contact-fact__value ccx-contact-fact__link" href={`mailto:${detail.email}`}>{detail.email}</a>
                    ) : (
                      <span className="ccx-contact-fact__value ccx-contact-fact__value--muted">Not provided</span>
                    )}
                  </div>
                </div>
                <div className="ccx-contact-fact">
                  <span className="ccx-contact-fact__icon" aria-hidden="true">{uiIcon('phone', 16)}</span>
                  <div className="ccx-contact-fact__body">
                    <span className="ccx-contact-fact__label">Phone</span>
                    {detail.phone ? (
                      <a className="ccx-contact-fact__value ccx-contact-fact__link" href={`tel:${detail.phone}`}>{detail.phone}</a>
                    ) : (
                      <span className="ccx-contact-fact__value ccx-contact-fact__value--muted">Not provided</span>
                    )}
                  </div>
                </div>
                <div className="ccx-contact-fact">
                  <span className="ccx-contact-fact__icon" aria-hidden="true">{uiIcon('building', 16)}</span>
                  <div className="ccx-contact-fact__body">
                    <span className="ccx-contact-fact__label">Company</span>
                    {detail.company ? (
                      <span className="ccx-contact-fact__value ccx-contact-fact__value--inline">
                        {detail.company}
                        <span className={`ccx-companies__role ccx-companies__role--${detail.company_role === 'staff' ? 'staff' : 'customer'}`}>
                          {detail.company_role === 'staff' ? 'Staff' : 'Customer'}
                        </span>
                      </span>
                    ) : (
                      <span className="ccx-contact-fact__value ccx-contact-fact__value--muted">Not linked</span>
                    )}
                  </div>
                </div>
                <div className="ccx-contact-fact">
                  <span className="ccx-contact-fact__icon" aria-hidden="true">{uiIcon('location', 16)}</span>
                  <div className="ccx-contact-fact__body">
                    <span className="ccx-contact-fact__label">Location</span>
                    {detail.location ? (
                      <span className="ccx-contact-fact__value">{formatLocation(detail.location)}</span>
                    ) : (
                      <span className="ccx-contact-fact__value ccx-contact-fact__value--muted">Not provided</span>
                    )}
                  </div>
                </div>
                {detail.title && (
                  <div className="ccx-contact-fact">
                    <span className="ccx-contact-fact__icon" aria-hidden="true">{uiIcon('building', 16)}</span>
                    <div className="ccx-contact-fact__body">
                      <span className="ccx-contact-fact__label">Job title</span>
                      <span className="ccx-contact-fact__value">{detail.title}</span>
                    </div>
                  </div>
                )}
                {(() => {
                  const links = SOCIAL_FIELDS
                    .map(({ key, label }) => ({ key, label, value: (detail.social?.[key] ?? '').trim() }))
                    .filter((item) => item.value);
                  if (links.length === 0) return null;
                  return (
                    <div className="ccx-contact-fact ccx-contact-fact--wide">
                      <span className="ccx-contact-fact__icon" aria-hidden="true">{uiIcon('link', 16)}</span>
                      <div className="ccx-contact-fact__body">
                        <span className="ccx-contact-fact__label">Social &amp; web</span>
                        <div className="ccx-contact-preview__social-list">
                          {links.map(({ key, label, value }) => (
                            <a
                              key={key}
                              className="ccx-contact-preview__social-link"
                              href={socialHref(key, value)}
                              target="_blank"
                              rel="noreferrer"
                              data-testid={`contact-social-${key}`}
                            >
                              <span>{label}</span>
                              {uiIcon('external', 12)}
                            </a>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </PreviewCard>

            <PreviewCard title="Channels" count={detail.identities.length} testId="contact-channels-card">
              {detail.identities.length === 0 ? (
                <div className="ccx-contact-preview__empty">No linked channels yet. Channels link automatically when this person messages you.</div>
              ) : (
                <div className="ccx-contact-preview__channel-grid">
                  {detail.identities.map((idn, i) => {
                    const icon = platformIcon(idn.channel_platform ?? idn.provider);
                    const platform = platformLabel(idn.channel_platform ?? idn.provider);
                    return (
                      <div className="ccx-contact-preview__channel" key={`${idn.channel_id}-${idn.source_id}-${i}`}>
                        <span className="ccx-contact-preview__channel-icon" style={{ color: icon.color }}>{icon.icon}</span>
                        <div className="ccx-contact-preview__channel-body">
                          <span className="ccx-contact-preview__channel-name">{platform}</span>
                          <span className="ccx-contact-preview__channel-meta">
                            {idn.handle ? `@${idn.handle.replace(/^@/, '')}` : idn.source_id}
                            {idn.channel_name ? ` · ${idn.channel_name}` : ''}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </PreviewCard>

            <PreviewCard
              title="Connected app records"
              count={appEvents.length}
              testId="contacts-app-records"
              description="Orders, line-item products and payments from connected apps (WooCommerce, Shopify, Paystack, Flutterwave, Monnify, Bachs, Paddle, Stripe …) matched to this person by email or phone — the same records shown in the conversation Business context panel."
              action={<Button label={appLoading ? 'Refreshing…' : 'Refresh'} variant="ghost" size="sm" isDisabled={appLoading} onClick={() => void loadContactApps(detail.id)} data-testid="contacts-app-refresh" />}
            >
              {appLoading ? (
                <div className="ccx-contact-preview__empty">Loading app records…</div>
              ) : appEvents.length === 0 ? (
                <div className="ccx-contact-preview__empty" data-testid="contacts-app-empty">No connected-app records linked to this contact yet.</div>
              ) : (
                <div className="ccx-contact-preview__stack">
                  {appEvents.map((ev) => {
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
                        <div className="ccx-contact-preview__record-time">{new Date(ev.created_at).toLocaleString()}</div>
                      </div>
                    );
                  })}
                </div>
              )}
            </PreviewCard>

            <PreviewCard title="Conversations" count={detail.conversations.length} testId="contact-conversations-card">
              {detail.conversations.length === 0 ? (
                <div className="ccx-contact-preview__empty">No conversations yet. Threads appear here as this person gets in touch.</div>
              ) : (
                <div className="ccx-contact-preview__stack">
                  {detail.conversations.map((c) => {
                    const platform = platformLabel(c.channel_platform || c.channel_name || '');
                    const icon = platformIcon(c.channel_platform || c.channel_name || '');
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className="ccx-contact-preview__conversation"
                        onClick={() => openThread(c.id)}
                        data-testid={`contacts-conv-${c.id}`}
                      >
                        <span className="ccx-contact-preview__conversation-icon" style={{ color: icon.color }} aria-hidden="true">{icon.icon}</span>
                        <span className="ccx-contact-preview__conversation-body">
                          <span className="ccx-contact-preview__conversation-subject">{c.subject || '(no subject)'}</span>
                          <span className="ccx-contact-preview__conversation-meta">
                            {platform} · {c.last_message_at ? new Date(c.last_message_at).toLocaleDateString() : '—'}
                          </span>
                        </span>
                        <span className={`ccx-contact-preview__status ccx-contact-preview__status--${c.status}`}>{c.status}</span>
                        <span className="ccx-contact-preview__conversation-open" aria-hidden="true">›</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </PreviewCard>

            <PreviewCard title="Notes" count={detail.notes.length} testId="contact-notes-card">
              <div className="ccx-contact-preview__note-composer">
                <TextArea label="" value={noteBody} onChange={setNoteBody} placeholder="Write an internal note — only your team can see it" rows={3} data-testid="contacts-note-input" />
                <div className="ccx-contact-preview__note-composer-foot">
                  <span className="ccx-contact-preview__note-hint">Internal note — never sent to the customer</span>
                  <Button label="Add note" variant="primary" size="sm" isDisabled={!noteBody.trim()} onClick={() => void addNote()} data-testid="contacts-note-add" />
                </div>
              </div>
              {detail.notes.length === 0 ? (
                <div className="ccx-contact-preview__empty">No notes yet — add the first internal note above.</div>
              ) : (
                <div className="ccx-contact-preview__notes">
                  {detail.notes.map((n) => (
                    <div className="ccx-contact-preview__note" key={n.id}>
                      <div className="ccx-contact-preview__note-body">{n.body}</div>
                      <div className="ccx-contact-preview__note-meta">{new Date(n.created_at).toLocaleString()}</div>
                    </div>
                  ))}
                </div>
              )}
            </PreviewCard>
          </div>
        ) : (
          <div className="ccx-contacts__detail-empty" data-testid="contacts-detail-empty">
            Select a contact from the list.
          </div>
        )}
      </div>
      </div>
      ) : (
        <div className="ccx-contacts__body" data-testid="companies-body">
          <div className="ccx-contacts__list" data-testid="companies-list">
            <div className="ccx-contacts__list-head">
              <div className="ccx-channels__search">
                <SearchIcon />
                <input
                  placeholder="Search companies"
                  value={companySearch}
                  onChange={(e) => setCompanySearch(e.target.value)}
                  data-testid="companies-search"
                />
              </div>
              <span className="ccx-contacts__count" data-testid="companies-count">{companies.length}</span>
            </div>
            {companiesLoading && companies.length === 0 ? (
              <div className="ccx-channels__state" data-testid="companies-loading">Loading companies…</div>
            ) : companies.length === 0 ? (
              <div className="ccx-channels__state" data-testid="companies-empty">No companies yet — add one or set a company on a contact.</div>
            ) : (
              <div className="ccx-contacts__rows">
                {companies.map((co) => (
                  <button
                    key={co.id}
                    type="button"
                    className={`ccx-contacts__row${co.id === selectedCompanyId ? ' is-active' : ''}`}
                    onClick={() => void openCompanyDetail(co.id)}
                    data-testid={`companies-row-${co.id}`}
                  >
                    <span className="ccx-contacts__avatar" aria-hidden="true">{(co.name || '?').charAt(0).toUpperCase()}</span>
                    <span className="ccx-contacts__row-body">
                      <span className="ccx-contacts__row-name">{co.name}</span>
                      <span className="ccx-contacts__row-sub">
                        {[co.domain, co.email, co.phone].filter(Boolean).join(' · ') || `${co.contacts} linked contact${co.contacts === 1 ? '' : 's'}`}
                      </span>
                    </span>
                    <span className="ccx-companies__counts">
                      <span className="ccx-companies__count-pill">{co.staff_count} staff</span>
                      <span className="ccx-companies__count-pill">{co.customer_count} customer</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="ccx-contacts__detail" data-testid="companies-detail">
            {companyDetailLoading ? (
              <div className="ccx-channels__state">Loading company…</div>
            ) : companyDetail ? (
              <>
                <div className="ccx-contacts__detail-head">
                  <span className="ccx-contacts__avatar ccx-contacts__avatar--lg" aria-hidden="true">
                    {(companyDetail.name || '?').charAt(0).toUpperCase()}
                  </span>
                  <div>
                    <h3 className="ccx-contacts__detail-name">{companyDetail.name}</h3>
                    <div className="ccx-contacts__detail-sub">
                      {companyDetail.domain && <span>{companyDetail.domain}</span>}
                      {companyDetail.website && (
                        <a href={/^https?:\/\//i.test(companyDetail.website) ? companyDetail.website : `https://${companyDetail.website}`} target="_blank" rel="noreferrer">
                          {companyDetail.website}
                        </a>
                      )}
                      {companyDetail.email && <span>{companyDetail.email}</span>}
                      {companyDetail.phone && <span>{companyDetail.phone}</span>}
                      {companyDetail.industry && <span>{companyDetail.industry}</span>}
                    </div>
                  </div>
                </div>

                {companyDetail.address && <p className="ccx-companies__meta-line">{companyDetail.address}</p>}
                {companyDetail.notes && <p className="ccx-companies__meta-line">{companyDetail.notes}</p>}

                <div className="ccx-contacts__detail-actions">
                  <Button
                    label="Link contact"
                    variant="primary"
                    size="sm"
                    onClick={() => { setCompanyLinkQuery(''); setCompanyLinkRole('customer'); setCompanyLinkOpen(true); }}
                    data-testid="company-link-contact"
                  />
                  <Button label="Edit" variant="ghost" size="sm" onClick={() => openCompanyEdit(companyDetail)} data-testid="companies-edit" />
                  <Button label="Delete" variant="ghost" size="sm" onClick={() => setCompanyDeleteOpen(true)} data-testid="companies-delete" />
                </div>

                <div className="ccx-services__card">
                  <div className="ccx-contacts__app-head">
                    <h4 className="ccx-services__card-title">Linked staff &amp; customers ({companyContacts.length})</h4>
                    <span className="ccx-contacts__count" data-testid="company-role-counts">
                      {companyDetail.staff_count} staff · {companyDetail.customer_count} customers
                    </span>
                  </div>
                  {companyContacts.length === 0 ? (
                    <div className="ccx-contacts__empty" data-testid="company-contacts-empty">
                      No people linked yet — link contacts as staff or customers to keep records together.
                    </div>
                  ) : (
                    <div className="ccx-companies__people">
                      {companyContacts.map((ct) => (
                        <div key={ct.id} className="ccx-companies__person" data-testid={`company-contact-${ct.id}`}>
                          <span className="ccx-contacts__avatar" aria-hidden="true">{(ct.name || '?').charAt(0).toUpperCase()}</span>
                          <div className="ccx-companies__person-body">
                            <div className="ccx-companies__person-name">
                              {ct.name}{' '}
                              <span className={`ccx-companies__role ccx-companies__role--${ct.company_role === 'staff' ? 'staff' : 'customer'}`}>
                                {ct.company_role === 'staff' ? 'Staff' : 'Customer'}
                              </span>
                            </div>
                            <div className="ccx-contacts__row-sub">
                              {[ct.title, ct.email, ct.phone].filter(Boolean).join(' · ') || 'No contact details'}
                              {' · '}{ct.conversations} conversation{ct.conversations === 1 ? '' : 's'}
                            </div>
                          </div>
                          <Button
                            label="Open"
                            variant="ghost"
                            size="sm"
                            onClick={() => { setTab('contacts'); setSearch(''); setSelectedId(ct.id); }}
                            data-testid={`company-contact-open-${ct.id}`}
                          />
                          <Button
                            label="Unlink"
                            variant="ghost"
                            size="sm"
                            onClick={() => void unlinkCompanyContact(ct.id)}
                            data-testid={`company-contact-unlink-${ct.id}`}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="ccx-contacts__detail-empty" data-testid="companies-detail-empty">
                Select a company from the list.
              </div>
            )}
          </div>
        </div>
      )}

      <Dialog isOpen={createOpen} onOpenChange={setCreateOpen} width={480}>
        <Layout
          header={<DialogHeader title="Add contact" onOpenChange={() => setCreateOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <TextInput autoComplete="off" label="Full name *" value={fName} onChange={setFName} data-testid="contacts-create-name" />
                <TextInput autoComplete="off" label="Email" value={fEmail} onChange={setFEmail} data-testid="contacts-create-email" />
                <TextInput autoComplete="off" label="Phone" value={fPhone} onChange={setFPhone} data-testid="contacts-create-phone" />
                <TextInput autoComplete="off" label="Company" value={fCompany} onChange={setFCompany} placeholder="Company name (creates/links a company record)" data-testid="contacts-create-company" />
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Record type</span>
                  <select className="ccx-templates__wa-select" value={fCompanyRole} onChange={(e) => setFCompanyRole(e.target.value === 'staff' ? 'staff' : 'customer')} data-testid="contacts-create-role">
                    <option value="customer">Customer</option>
                    <option value="staff">Staff</option>
                  </select>
                </label>
                <DialogActions>
                  <Button label="Cancel" variant="ghost" onClick={() => setCreateOpen(false)} />
                  <Button label="Create contact" variant="primary" isDisabled={saving || !fName.trim()} onClick={() => void createContact()} data-testid="contacts-create-save" />
                </DialogActions>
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
                <TextInput autoComplete="off" label="Company" value={fCompany} onChange={setFCompany} placeholder="Company name (creates/links a company record)" />
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Company record type</span>
                  <select className="ccx-templates__wa-select" value={fCompanyRole} onChange={(e) => setFCompanyRole(e.target.value === 'staff' ? 'staff' : 'customer')} data-testid="contacts-edit-role">
                    <option value="customer">Customer</option>
                    <option value="staff">Staff</option>
                  </select>
                </label>
                <TextInput autoComplete="off" label="Location" value={fLocation} onChange={setFLocation} placeholder="City, Country (or discovered from visitor IP)" />
                <DialogActions>
                  <Button label="Cancel" variant="ghost" onClick={() => setEditOpen(false)} />
                  <Button label="Save changes" variant="primary" isDisabled={saving} onClick={() => void saveEdit()} data-testid="contacts-edit-save" />
                </DialogActions>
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
                <DialogActions>
                  <Button label="Cancel" variant="ghost" onClick={() => setDeleteOpen(false)} />
                  <Button label="Delete contact" variant="destructive" isDisabled={saving} onClick={() => void destroy()} data-testid="contacts-delete-confirm" />
                </DialogActions>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      <Dialog isOpen={companyFormOpen} onOpenChange={setCompanyFormOpen} width={520}>
        <Layout
          header={<DialogHeader title={companyEditingId ? 'Edit company' : 'Add company'} onOpenChange={() => setCompanyFormOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <TextInput autoComplete="off" label="Company name *" value={companyForm.name} onChange={(v) => setCompanyForm((f) => ({ ...f, name: v }))} data-testid="company-form-name" />
                <div className="ccx-channels__cred-row">
                  <TextInput autoComplete="off" label="Domain" value={companyForm.domain} onChange={(v) => setCompanyForm((f) => ({ ...f, domain: v }))} placeholder="acme.com" data-testid="company-form-domain" />
                  <TextInput autoComplete="off" label="Website" value={companyForm.website} onChange={(v) => setCompanyForm((f) => ({ ...f, website: v }))} placeholder="https://acme.com" data-testid="company-form-website" />
                </div>
                <div className="ccx-channels__cred-row">
                  <TextInput autoComplete="off" label="Email" value={companyForm.email} onChange={(v) => setCompanyForm((f) => ({ ...f, email: v }))} data-testid="company-form-email" />
                  <TextInput autoComplete="off" label="Phone" value={companyForm.phone} onChange={(v) => setCompanyForm((f) => ({ ...f, phone: v }))} data-testid="company-form-phone" />
                </div>
                <div className="ccx-channels__cred-row">
                  <TextInput autoComplete="off" label="Industry" value={companyForm.industry} onChange={(v) => setCompanyForm((f) => ({ ...f, industry: v }))} data-testid="company-form-industry" />
                  <TextInput autoComplete="off" label="Address" value={companyForm.address} onChange={(v) => setCompanyForm((f) => ({ ...f, address: v }))} data-testid="company-form-address" />
                </div>
                <TextArea label="Notes" value={companyForm.notes} onChange={(v) => setCompanyForm((f) => ({ ...f, notes: v }))} rows={3} data-testid="company-form-notes" />
                <DialogActions>
                  <Button label="Cancel" variant="ghost" onClick={() => setCompanyFormOpen(false)} />
                  <Button label={companyEditingId ? 'Save changes' : 'Create company'} variant="primary" isDisabled={saving || !companyForm.name.trim()} onClick={() => void saveCompany()} data-testid="company-form-save" />
                </DialogActions>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      <Dialog isOpen={companyLinkOpen} onOpenChange={setCompanyLinkOpen} width={520}>
        <Layout
          header={<DialogHeader title="Link a contact to company" onOpenChange={() => setCompanyLinkOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <p className="ccx-channels__cred-desc">Choose whether this person is staff or a customer at {companyDetail?.name}.</p>
                <div className="ccx-companies__role-switch" role="group" aria-label="Record type">
                  <button type="button" className={`ccx-companies__role-btn${companyLinkRole === 'staff' ? ' is-active' : ''}`} aria-pressed={companyLinkRole === 'staff'} onClick={() => setCompanyLinkRole('staff')} data-testid="company-link-role-staff">Staff</button>
                  <button type="button" className={`ccx-companies__role-btn${companyLinkRole === 'customer' ? ' is-active' : ''}`} aria-pressed={companyLinkRole === 'customer'} onClick={() => setCompanyLinkRole('customer')} data-testid="company-link-role-customer">Customer</button>
                </div>
                <TextInput autoComplete="off" label="Search contacts" value={companyLinkQuery} onChange={setCompanyLinkQuery} placeholder="Name, email or phone…" data-testid="company-link-search" />
                <div className="ccx-contacts__merge-results">
                  {companyLinkResults.length === 0 && <div className="ccx-contacts__empty">No matching unlinked contacts.</div>}
                  {companyLinkResults.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="ccx-contacts__merge-row"
                      onClick={() => void linkCompanyContact(c.id)}
                      data-testid={`company-link-option-${c.id}`}
                    >
                      <span className="ccx-contacts__merge-name">{c.name}</span>
                      {c.email && <span className="ccx-contacts__merge-email">{c.email}</span>}
                    </button>
                  ))}
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      <Dialog isOpen={companyDeleteOpen} onOpenChange={setCompanyDeleteOpen}>
        <Layout
          header={<DialogHeader title={`Delete ${companyDetail?.name ?? 'company'}?`} onOpenChange={() => setCompanyDeleteOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-channels__dialog-body">
                <p className="ccx-channels__cred-desc">Contacts stay in the CRM and are simply unlinked from this company.</p>
                <DialogActions>
                  <Button label="Cancel" variant="ghost" onClick={() => setCompanyDeleteOpen(false)} />
                  <Button label="Delete company" variant="destructive" isDisabled={saving} onClick={() => void deleteCompany()} data-testid="companies-delete-confirm" />
                </DialogActions>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>
    </div>
  );
}
