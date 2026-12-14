// ConvoCX unified inbox — contact panel (4th pane, Chatwoot ContactPanel parity).
// Header per the Chatwoot reference: profile photo, name (+ CRM record link),
// title/company line, linked social icons, email/phone/company/location rows
// with copy buttons, and the action icon row: message · edit · merge · delete.
// Sections below: linked channels, history, notes, macros.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, TextInput, useToast } from '@astryxdesign/core';
import { AvatarCircle } from '../brand/AvatarCircle';
import { api } from './api';
import { platformIcon } from '../brand/platformIcons';
import { uiIcon } from '../brand/uiIcons';
import type { ContactDetail, Macro } from './types';

interface ContactPanelProps {
  conversationId: string | null;
  accountName?: string;
  onGoConversation: (id: string) => void;
  onContactResolved?: (contactId: string) => void;
}

/** Split a social input into handle + link (accepts bare handles or URLs). */
function normalizeSocial(value: string, base: string): string {
  const v = value.trim();
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  return `https://${base}/${v.replace(/^@/, '')}`;
}

export function ContactPanel({ conversationId, onGoConversation }: ContactPanelProps) {
  const toast = useToast();
  const [detail, setDetail] = useState<ContactDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [noteBody, setNoteBody] = useState('');
  const [editing, setEditing] = useState(false);
  const [merging, setMerging] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editCompany, setEditCompany] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editSocial, setEditSocial] = useState({ facebook: '', twitter: '', linkedin: '', github: '' });
  const [linkQuery, setLinkQuery] = useState('');
  const [linkResults, setLinkResults] = useState<Array<{ id: string; name: string; email?: string | null }>>([]);
  const [linkSearching, setLinkSearching] = useState(false);
  const [macros, setMacros] = useState<Macro[]>([]);
  const [macroName, setMacroName] = useState('');
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  // Conversations / Notes / Macros sections are collapsible, closed by default.
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const toggleSection = (key: string) => setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));

  const load = useCallback(async () => {
    if (!conversationId) {
      setDetail(null);
      return;
    }
    setLoading(true);
    try {
      const res = await api.contactForConversation(conversationId);
      const attrs = ((res.contact as unknown as { additional_attributes?: Record<string, unknown> }).additional_attributes ?? {}) as Record<string, unknown>;
      const social = (attrs.social ?? {}) as { facebook?: string; twitter?: string; linkedin?: string; github?: string };
      setDetail({
        ...res.contact,
        title: (attrs.title as string | undefined) ?? null,
        company: (attrs.company as string | undefined) ?? null,
        location: (attrs.location as string | undefined) ?? null,
        social,
        identities: res.identities,
        conversations: res.conversations,
        notes: res.notes,
      });
      setEditName(res.contact.name ?? '');
      setEditEmail(res.contact.email ?? '');
      setEditPhone(res.contact.phone ?? '');
      setEditTitle((attrs.title as string | undefined) ?? '');
      setEditCompany((attrs.company as string | undefined) ?? '');
      setEditLocation((attrs.location as string | undefined) ?? '');
      setEditSocial({
        facebook: social.facebook?.replace(/^https?:\/\/[^/]+\//, '') ?? '',
        twitter: social.twitter?.replace(/^https?:\/\/[^/]+\//, '') ?? '',
        linkedin: social.linkedin?.replace(/^https?:\/\/[^/]+\//, '') ?? '',
        github: social.github?.replace(/^https?:\/\/[^/]+\//, '') ?? '',
      });
    } catch {
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [conversationId]);

  useEffect(() => {
    void load();
    void api.listMacros().then((r) => setMacros(r.macros)).catch(() => {});
  }, [load]);

  const addNote = async () => {
    if (!detail || !noteBody.trim()) return;
    try {
      const res = await api.addContactNote(detail.id, noteBody.trim());
      setDetail((d) => (d ? { ...d, notes: [res.note, ...d.notes] } : d));
      setNoteBody('');
      toast({ body: 'Note added' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not add note', type: 'error' });
    }
  };

  const saveEdit = async () => {
    if (!detail) return;
    try {
      const res = await api.updateContact(detail.id, {
        name: editName.trim() || detail.name,
        email: editEmail.trim() || null,
        phone: editPhone.trim() || null,
        title: editTitle.trim() || null,
        company: editCompany.trim() || null,
        location: editLocation.trim() || null,
        socialLinks: {
          facebook: normalizeSocial(editSocial.facebook, 'facebook.com') || undefined,
          twitter: normalizeSocial(editSocial.twitter, 'x.com') || undefined,
          linkedin: normalizeSocial(editSocial.linkedin, 'linkedin.com/in') || undefined,
          github: normalizeSocial(editSocial.github, 'github.com') || undefined,
        },
      });
      setDetail((d) => {
        if (!d) return d;
        const { identities, conversations, ...rest } = res.contact as unknown as Record<string, unknown>;
        void identities;
        void conversations;
        const attrs = ((rest as { additional_attributes?: Record<string, unknown> }).additional_attributes ?? {}) as Record<string, unknown>;
        return {
          ...d,
          ...(rest as Partial<typeof d>),
          title: (attrs.title as string | undefined) ?? null,
          company: (attrs.company as string | undefined) ?? null,
          location: (attrs.location as string | undefined) ?? null,
          social: (attrs.social ?? {}) as typeof d.social,
        };
      });
      setEditing(false);
      toast({ body: 'Contact updated' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not update contact', type: 'error' });
    }
  };

  const linkContact = async (targetId: string) => {
    if (!detail || !targetId.trim()) return;
    try {
      const res = await api.linkContacts(detail.id, targetId.trim());
      toast({ body: 'Contacts linked — one person now' });
      setMerging(false);
      setDetail((prev) => {
        if (!prev) return prev;
        const { identities, conversations, ...rest } = res.contact as unknown as Record<string, unknown>;
        void identities;
        void conversations;
        return { ...prev, ...(rest as Partial<typeof prev>) };
      });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not link contacts', type: 'error' });
    }
  };

  // Merge search (Chatwoot merge-contact parity): searchable list of existing
  // people instead of pasting a raw UUID.
  useEffect(() => {
    if (!merging) return;
    const q = linkQuery.trim();
    const t = setTimeout(() => {
      setLinkSearching(true);
      api.listContacts(q || undefined)
        .then((r) => setLinkResults(r.contacts.filter((c) => c.id !== detail?.id).slice(0, 8)))
        .catch(() => setLinkResults([]))
        .finally(() => setLinkSearching(false));
    }, 250);
    return () => clearTimeout(t);
  }, [linkQuery, merging, detail?.id]);

  const deleteContact = async () => {
    if (!detail) return;
    try {
      await api.deleteContact(detail.id);
      setDeleting(false);
      toast({ body: 'Contact card deleted' });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not delete contact', type: 'error' });
    }
  };

  const runMacro = async (macro: Macro) => {
    if (!conversationId) return;
    try {
      const res = await api.runMacro(macro.id, conversationId);
      if (res.reply) {
        window.dispatchEvent(new CustomEvent('ccx:macro-reply', { detail: { body: res.reply } }));
      }
      toast({ body: `Macro "${macro.name}" applied — reply ready in composer` });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not run macro', type: 'error' });
    }
  };

  const saveMacro = async () => {
    if (!macroName.trim()) return;
    try {
      const res = await api.createMacro({ name: macroName.trim(), replyBody: '', actions: [] });
      setMacros((m) => [...m, res.macro]);
      setMacroName('');
      toast({ body: 'Macro saved' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save macro', type: 'error' });
    }
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ body: 'Copied' });
    } catch {
      toast({ body: 'Copy failed', type: 'error' });
    }
  };

  const focusComposer = () => {
    composerInputRef.current = document.querySelector<HTMLTextAreaElement>('[data-testid="inbox-composer"] textarea');
    composerInputRef.current?.focus();
    composerInputRef.current?.scrollIntoView({ block: 'nearest' });
  };

  if (!conversationId) {
    return <div className="ccx-inbox__contact" data-testid="inbox-contact" />;
  }

  const socialEntries: Array<{ key: string; href: string }> = detail?.social
    ? ([
        ['facebook', detail.social.facebook],
        ['twitter', detail.social.twitter],
        ['linkedin', detail.social.linkedin],
        ['github', detail.social.github],
      ] as const)
        .filter(([, href]) => Boolean(href))
        .map(([key, href]) => ({ key, href: href as string }))
    : [];

  // One icon per platform, always linking to the customer's profile when a
  // URL can be derived: stored social links win (bare handles get the
  // platform base), otherwise the identity's source_id maps to a profile
  // URL (numeric Facebook/WhatsApp ids, handle-like ids for the rest).
  // Email identities are excluded — the email itself is shown as text with
  // a copy button in the facts list, an envelope icon would only duplicate it.
  const PLATFORM_ALIASES: Record<string, string> = {
    facebook_page: 'facebook', facebook_group: 'facebook', linkedin_page: 'linkedin', x: 'twitter',
  };
  const SOCIAL_BASES: Record<string, string> = {
    facebook: 'https://www.facebook.com/', twitter: 'https://x.com/',
    linkedin: 'https://www.linkedin.com/in/', github: 'https://github.com/',
    instagram: 'https://www.instagram.com/', telegram: 'https://t.me/',
  };
  const absoluteSocialHref = (key: string, href: string): string => {
    if (/^https?:\/\//i.test(href)) return href;
    const base = SOCIAL_BASES[key];
    return base ? base + href.replace(/^@/, '') : href;
  };
  const identityProfileHref = (key: string, sourceId: string): string | undefined => {
    const id = (sourceId ?? '').trim();
    if (!id) return undefined;
    const digits = id.replace(/[^0-9]/g, '');
    const handleLike = /^[A-Za-z0-9_.-]+$/.test(id) && !/^\d+$/.test(id);
    switch (key) {
      case 'facebook':
        return /^\d+$/.test(id) ? `https://www.facebook.com/profile.php?id=${id}` : undefined;
      case 'whatsapp':
        return digits.length >= 7 ? `https://wa.me/${digits}` : undefined;
      case 'instagram':
        return handleLike ? `https://www.instagram.com/${id.replace(/^@/, '')}` : undefined;
      case 'telegram':
        return handleLike ? `https://t.me/${id.replace(/^@/, '')}` : undefined;
      case 'twitter':
        return handleLike ? `https://x.com/${id.replace(/^@/, '')}` : undefined;
      case 'linkedin':
        return handleLike ? `https://www.linkedin.com/in/${id}` : undefined;
      case 'github':
        return handleLike ? `https://github.com/${id}` : undefined;
      default:
        return undefined;
    }
  };
  const unifiedSocial = ((): Array<{ key: string; href?: string; title: string }> => {
    const byKey = new Map<string, { key: string; href?: string; title: string }>();
    for (const s of socialEntries) {
      const key = PLATFORM_ALIASES[s.key] ?? s.key;
      byKey.set(key, { key, href: absoluteSocialHref(key, s.href), title: s.key });
    }
    for (const idn of detail?.identities ?? []) {
      const raw = idn.channel_platform ?? idn.provider;
      const key = PLATFORM_ALIASES[raw] ?? raw;
      if (key === 'email' || key === 'gmail') continue;
      if (!byKey.has(key)) {
        byKey.set(key, { key, href: identityProfileHref(key, idn.source_id), title: idn.channel_name ?? raw });
      }
    }
    return [...byKey.values()].slice(0, 8);
  })();

  return (
    <div className="ccx-inbox__contact" data-testid="inbox-contact">
      {loading && <div className="ccx-contact__state">Loading contact…</div>}
      {!loading && !detail && <div className="ccx-contact__state">No contact yet.</div>}
      {detail && (
        <>
          {/* ── Contact card (Chatwoot ContactInfo parity) ─────────────── */}
          <div className="ccx-contact__card">
            <div className="ccx-contact__head">
              <AvatarCircle name={detail.name || 'Unknown'} size={48} tone="customer" src={detail.avatar_url} />
            </div>
            <div className="ccx-contact__namerow">
              <div className="ccx-contact__name" data-testid="contact-name">{detail.name}</div>
              <a
                className="ccx-contact__crm-link"
                href={`#/contacts?contact=${encodeURIComponent(detail.id)}`}
                title="Open CRM record"
                aria-label="Open CRM record"
                data-testid="contact-crm-link"
              >
                {uiIcon('external', 14)}
              </a>
            </div>
            {(detail.title || detail.company) && (
              <div className="ccx-contact__titleline" data-testid="contact-titleline">
                {[detail.title, detail.company].filter(Boolean).join(' · ')}
              </div>
            )}

            {/* Linked social platforms (identities + stored social links) */}

            {/* Contact facts with icons + copy */}
            <div className="ccx-contact__facts">
              {detail.email && (
                <div className="ccx-contact__fact">
                  <span className="ccx-contact__fact-value" data-testid="contact-email">{detail.email}</span>
                  <button type="button" className="ccx-contact__fact-copy" onClick={() => void copy(detail.email!)} aria-label="Copy email">
                    {uiIcon('copy', 13)}
                  </button>
                </div>
              )}
              {detail.phone && (
                <div className="ccx-contact__fact">
                  <span className="ccx-contact__fact-icon">{uiIcon('phone', 15)}</span>
                  <span className="ccx-contact__fact-value">{detail.phone}</span>
                  <button type="button" className="ccx-contact__fact-copy" onClick={() => void copy(detail.phone!)} aria-label="Copy phone">
                    {uiIcon('copy', 13)}
                  </button>
                </div>
              )}
              {detail.company && (
                <div className="ccx-contact__fact">
                  <span className="ccx-contact__fact-icon">{uiIcon('building', 15)}</span>
                  <span className="ccx-contact__fact-value">{detail.company}</span>
                </div>
              )}
              {detail.location && (
                <div className="ccx-contact__fact">
                  <span className="ccx-contact__fact-icon">{uiIcon('location', 15)}</span>
                  <span className="ccx-contact__fact-value">{detail.location}</span>
                </div>
              )}
              {detail.created_at && (
                <div className="ccx-contact__fact">
                  <span className="ccx-contact__fact-icon">{uiIcon('external', 15)}</span>
                  <span className="ccx-contact__fact-value">Customer since {new Date(detail.created_at).toLocaleDateString()}</span>
                </div>
              )}
              {!detail.email && !detail.phone && !detail.company && !detail.location && (
                <div className="ccx-contact__empty">Add email, phone, company or location via edit.</div>
              )}
            </div>

            {unifiedSocial.length > 0 && (
              <div className="ccx-contact__social" data-testid="contact-social">
                {unifiedSocial.map((s) => s.href ? (
                  <a key={s.key} href={s.href} target="_blank" rel="noreferrer" className="ccx-contact__social-icon" title={`Open ${s.key} profile`}>
                    {platformIcon(s.key).icon}
                  </a>
                ) : (
                  <span key={s.key} className="ccx-contact__social-icon" title={s.title}>
                    {platformIcon(s.key).icon}
                  </span>
                ))}
              </div>
            )}

                        {/* Action icon row: message · edit · merge · delete (Chatwoot) */}
            <div className="ccx-contact__actions" data-testid="contact-actions">
              <button
                type="button"
                className="ccx-contact__action is-primary"
                onClick={focusComposer}
                title="Message — focus the composer"
                aria-label="Message"
                data-testid="contact-action-message"
              >
                {uiIcon('message', 16)}
              </button>
              <button
                type="button"
                className={`ccx-contact__action${editing ? ' is-active' : ''}`}
                onClick={() => { setEditing((v) => !v); setMerging(false); }}
                title="Edit contact"
                aria-label="Edit contact"
                data-testid="contact-action-edit"
              >
                {uiIcon('edit', 16)}
              </button>
              <button
                type="button"
                className={`ccx-contact__action${merging ? ' is-active' : ''}`}
                onClick={() => { setMerging((v) => !v); setEditing(false); }}
                title="Merge another contact into this person"
                aria-label="Merge contact"
                data-testid="contact-action-merge"
              >
                {uiIcon('merge', 16)}
              </button>
              <button
                type="button"
                className="ccx-contact__action is-danger"
                onClick={() => setDeleting(true)}
                title="Delete contact card"
                aria-label="Delete contact"
                data-testid="contact-action-delete"
              >
                {uiIcon('trash', 16)}
              </button>
            </div>

            {deleting && (
              <div className="ccx-contact__confirm" data-testid="contact-delete-confirm">
                <p>Delete this contact card? Identities and notes go with it; new messages recreate the card.</p>
                <div className="ccx-contact__row">
                  <Button label="Delete" variant="destructive" size="sm" onClick={() => void deleteContact()} data-testid="contact-delete-yes" />
                  <Button label="Cancel" variant="ghost" size="sm" onClick={() => setDeleting(false)} />
                </div>
              </div>
            )}

            {editing && (
              <div className="ccx-contact__edit" data-testid="contact-edit-form">
                <TextInput label="Name" value={editName} onChange={setEditName} />
                <TextInput label="Email" value={editEmail} onChange={setEditEmail} />
                <TextInput label="Phone" value={editPhone} onChange={setEditPhone} />
                <TextInput label="Job title" value={editTitle} onChange={setEditTitle} placeholder="e.g. Founder, CEO" />
                <TextInput label="Company" value={editCompany} onChange={setEditCompany} />
                <TextInput label="Location" value={editLocation} onChange={setEditLocation} placeholder="City, Country" />
                <div className="ccx-contact__social-grid">
                  <TextInput label="Facebook" value={editSocial.facebook} onChange={(v) => setEditSocial((s) => ({ ...s, facebook: v }))} placeholder="handle or URL" />
                  <TextInput label="Twitter / X" value={editSocial.twitter} onChange={(v) => setEditSocial((s) => ({ ...s, twitter: v }))} placeholder="handle or URL" />
                  <TextInput label="LinkedIn" value={editSocial.linkedin} onChange={(v) => setEditSocial((s) => ({ ...s, linkedin: v }))} placeholder="handle or URL" />
                  <TextInput label="GitHub" value={editSocial.github} onChange={(v) => setEditSocial((s) => ({ ...s, github: v }))} placeholder="handle or URL" />
                </div>
                <div className="ccx-contact__row">
                  <Button label="Save" variant="primary" size="sm" onClick={() => void saveEdit()} data-testid="contact-save" />
                  <Button label="Cancel" variant="ghost" size="sm" onClick={() => setEditing(false)} />
                </div>
              </div>
            )}

            {merging && (
              <div className="ccx-contact__edit" data-testid="contact-merge-form">
                <TextInput label="Search existing contacts" value={linkQuery} onChange={setLinkQuery} placeholder="Name, email or phone…" />
                <div className="ccx-contact__merge-results" data-testid="contact-merge-results">
                  {linkSearching && <div className="ccx-contact__empty">Searching…</div>}
                  {!linkSearching && linkResults.length === 0 && <div className="ccx-contact__empty">No matching contacts.</div>}
                  {linkResults.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="ccx-contact__merge-row"
                      onClick={() => void linkContact(c.id)}
                      data-testid={`contact-merge-option-${c.id}`}
                    >
                      <span className="ccx-contact__merge-name">{c.name}</span>
                      {c.email && <span className="ccx-contact__merge-email">{c.email}</span>}
                    </button>
                  ))}
                </div>
                <p className="ccx-contact__hint">Merging folds both cards into one person — conversations stay put.</p>
              </div>
            )}
          </div>

          {/* Cross-channel history (Chatwoot PreviousConversation parity) */}
          <div className="ccx-contact__section" data-testid="contact-history">
            <button type="button" className={`ccx-contact__section-toggle${openSections.history ? ' is-open' : ''}`} aria-expanded={!!openSections.history} onClick={() => toggleSection('history')} data-testid="contact-history-toggle"><h4>Conversations ({detail.conversations.length})</h4><span className="ccx-contact__section-chevron">▸</span></button>
            {openSections.history && (<>
            {detail.conversations.length === 0 && <div className="ccx-contact__empty">No other conversations.</div>}
            {detail.conversations.map((c) => (
              <button
                key={c.id}
                type="button"
                className="ccx-contact__convo"
                onClick={() => onGoConversation(c.id)}
                data-testid={`contact-convo-${c.id}`}
              >
                <span className="ccx-contact__convo-subject">{c.subject || c.channel_name || c.channel_platform || 'Conversation'}</span>
                <span className="ccx-contact__convo-meta">{c.channel_platform} · {c.status}</span>
              </button>
            ))}
            </>)}
          </div>

          {/* Notes timeline (Chatwoot ContactNotes parity) */}
          <div className="ccx-contact__section" data-testid="contact-notes">
            <button type="button" className={`ccx-contact__section-toggle${openSections.notes ? ' is-open' : ''}`} aria-expanded={!!openSections.notes} onClick={() => toggleSection('notes')} data-testid="contact-notes-toggle"><h4>Notes ({detail.notes.length})</h4><span className="ccx-contact__section-chevron">▸</span></button>
            {openSections.notes && (<>
            <div className="ccx-contact__row">
              <TextInput label="Add a note" value={noteBody} onChange={setNoteBody} placeholder="Internal note — never sent" />
              <Button label="Add" variant="ghost" size="sm" onClick={() => void addNote()} data-testid="contact-note-add" isDisabled={!noteBody.trim()} />
            </div>
            {detail.notes.map((n) => (
              <div className="ccx-contact__note" key={n.id}>
                <div className="ccx-contact__note-body">{n.body}</div>
                <div className="ccx-contact__note-meta">{new Date(n.created_at).toLocaleString()}</div>
              </div>
            ))}
            </>)}
          </div>

          {/* Macros (one-click reply + actions) */}
          <div className="ccx-contact__section" data-testid="contact-macros">
            <button type="button" className={`ccx-contact__section-toggle${openSections.macros ? ' is-open' : ''}`} aria-expanded={!!openSections.macros} onClick={() => toggleSection('macros')} data-testid="contact-macros-toggle"><h4>Macros ({macros.length})</h4><span className="ccx-contact__section-chevron">▸</span></button>
            {openSections.macros && (<>
            <div className="ccx-contact__row">
              <TextInput label="New macro name" value={macroName} onChange={setMacroName} placeholder="e.g. Refund approved" />
              <Button label="Save" variant="ghost" size="sm" onClick={() => void saveMacro()} data-testid="macro-save" isDisabled={!macroName.trim()} />
            </div>
            {macros.map((m) => (
              <div className="ccx-contact__macro" key={m.id}>
                <span className="ccx-contact__macro-name">{m.name}</span>
                <Button label={`Run ${m.name}`} variant="ghost" size="sm" onClick={() => void runMacro(m)} data-testid={`macro-run-${m.id}`} />
              </div>
            ))}
            </>)}
          </div>
        </>
      )}
    </div>
  );
}
