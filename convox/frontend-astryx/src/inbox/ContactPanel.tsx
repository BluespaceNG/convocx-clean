// ConvoCX unified inbox — contact panel (4th pane, Chatwoot ContactPanel parity).
// Header per the Chatwoot reference: profile photo, name (+ CRM record link),
// title/company line, linked social icons, email/phone/company/location rows
// with copy buttons, and the action icon row: message · edit · merge · delete.
// Sections below: linked channels, history, notes, macros.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, TextArea, TextInput, useToast } from '@astryxdesign/core';
import { AvatarCircle } from '../brand/AvatarCircle';
import { api } from './api';
import { platformIcon } from '../brand/platformIcons';
import { platformLabel } from './platformLabels';
import { formatLocation } from './location';
import { uiIcon } from '../brand/uiIcons';
import type { ContactDetail, Macro } from './types';

interface ContactPanelProps {
  conversationId: string | null;
  accountName?: string;
  onGoConversation: (id: string) => void;
  /** Mobile/tablet sheet: close the profile overlay (back to conversation). */
  onClose?: () => void;
  onContactResolved?: (contactId: string) => void;
}

/** Split a social input into handle + link (accepts bare handles or URLs). */
function normalizeSocial(value: string, base: string): string {
  const v = value.trim();
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  return `https://${base}/${v.replace(/^@/, '')}`;
}

/** Website field accepts a bare domain/path and stores a clickable URL. */
function normalizeWebsite(value: string): string {
  const v = value.trim();
  if (!v) return '';
  return /^https?:\/\//i.test(v) ? v : `https://${v}`;
}

const COUNTRY_NAME_CODES: Record<string, string> = {
  nigeria: 'NG', ghana: 'GH', kenya: 'KE', 'south africa': 'ZA', egypt: 'EG', morocco: 'MA', algeria: 'DZ',
  'united kingdom': 'GB', 'united states': 'US', canada: 'CA', germany: 'DE', france: 'FR', netherlands: 'NL',
  india: 'IN', china: 'CN', 'united arab emirates': 'AE', 'saudi arabia': 'SA', pakistan: 'PK', bangladesh: 'BD',
  philippines: 'PH', indonesia: 'ID', brazil: 'BR', australia: 'AU', ireland: 'IE', italy: 'IT', spain: 'ES',
  portugal: 'PT', sweden: 'SE', norway: 'NO', denmark: 'DK', finland: 'FI', poland: 'PL', turkiye: 'TR', turkey: 'TR',
  'south korea': 'KR', japan: 'JP', ethiopia: 'ET', tanzania: 'TZ', uganda: 'UG', cameroon: 'CM', senegal: 'SN',
  'ivory coast': 'CI', 'cote d ivoire': 'CI',
};

/** Flag emoji from an ISO country code, or from a trailing country name in a free-text location. */
export function countryFlag(countryCode: string | null | undefined, location?: string | null): string {
  let cc: string | undefined = countryCode?.toUpperCase();
  if (!cc && location) {
    const last = location.split(',').pop()?.trim().toLowerCase();
    if (last) cc = COUNTRY_NAME_CODES[last];
  }
  if (!cc || !/^[A-Z]{2}$/.test(cc)) return '';
  return cc.split('').map((c) => String.fromCodePoint(127397 + c.charCodeAt(0))).join('');
}

export function ContactPanel({ conversationId, onGoConversation, onClose }: ContactPanelProps) {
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
  const [editSocial, setEditSocial] = useState({ facebook: '', twitter: '', linkedin: '', github: '', instagram: '', website: '' });
  const [linkQuery, setLinkQuery] = useState('');
  const [linkResults, setLinkResults] = useState<Array<{ id: string; name: string; email?: string | null }>>([]);
  const [linkSearching, setLinkSearching] = useState(false);
  const [macros, setMacros] = useState<Macro[]>([]);
  const [macroName, setMacroName] = useState('');
  const [macroReply, setMacroReply] = useState('');
  const [macroResolve, setMacroResolve] = useState(false);
  const [macroPriority, setMacroPriority] = useState('');
  const [macroLabelId, setMacroLabelId] = useState('');
  const [macroLabels, setMacroLabels] = useState<Array<{ id: string; name: string }>>([]);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  // Conversations are open by default so the customer's history (and the
  // current conversation) is visible in the profile; notes/macros stay closed.
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({ history: true });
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
      const socialRaw = (attrs.social ?? {}) as { facebook?: string; twitter?: string; linkedin?: string; github?: string; instagram?: string; website?: string };
      const social = {
        ...socialRaw,
        website: socialRaw.website || (typeof attrs.website === 'string' ? attrs.website : '') || '',
      };
      setDetail({
        ...res.contact,
        title: (attrs.title as string | undefined) ?? null,
        company: (attrs.company as string | undefined) ?? null,
        location: formatLocation(((res.contact as unknown as { location?: string | null }).location ?? (attrs.location as string | undefined)) ?? null) || null,
        geoCountryCode: ((attrs.geo as { countryCode?: string } | undefined)?.countryCode ?? null) as string | null,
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
      setEditLocation(formatLocation(attrs.location as string | undefined));
      // Auto-fill known social handles: stored links first, then values
      // derived from channel identities (handles / numeric ids / IG @name).
      const fromIdentity = (key: string): string => {
        const idn = (res.identities ?? []).find((i) => {
          const raw = i.channel_platform ?? i.provider;
          const norm = raw === 'x' ? 'twitter' : raw.startsWith('facebook') ? 'facebook' : raw.startsWith('linkedin') ? 'linkedin' : raw;
          return norm === key;
        });
        if (!idn) return '';
        if (key === 'instagram' && idn.handle) return idn.handle;
        const sid = (idn.source_id ?? '').trim();
        if (/^tg--?\d+$/.test(sid) || sid.startsWith('mixpost:')) return '';
        return sid;
      };
      const bare = (url?: string): string => (url ?? '').replace(/^https?:\/\/[^/]+\//, '');
      setEditSocial({
        facebook: bare(social.facebook) || fromIdentity('facebook'),
        twitter: bare(social.twitter) || fromIdentity('twitter'),
        linkedin: bare(social.linkedin) || fromIdentity('linkedin'),
        github: bare(social.github) || fromIdentity('github'),
        instagram: bare(social.instagram) || fromIdentity('instagram'),
        website: social.website || '',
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
    void api.listLabels().then((r) => setMacroLabels(r.labels)).catch(() => {});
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
        location: formatLocation(editLocation) || null,
        socialLinks: {
          facebook: (/^\d+$/.test(editSocial.facebook.trim())
            ? `https://www.facebook.com/profile.php?id=${editSocial.facebook.trim()}`
            : normalizeSocial(editSocial.facebook, 'facebook.com')) || '',
          twitter: normalizeSocial(editSocial.twitter, 'x.com') || '',
          linkedin: normalizeSocial(editSocial.linkedin, 'linkedin.com/in') || '',
          github: normalizeSocial(editSocial.github, 'github.com') || '',
          instagram: normalizeSocial(editSocial.instagram, 'instagram.com') || '',
          website: normalizeWebsite(editSocial.website) || '',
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
          location: formatLocation(attrs.location as string | undefined) || null,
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
      window.dispatchEvent(new Event('convox:refetch-conversations'));
      toast({ body: `Saved reply "${macro.name}" applied — reply ready in composer` });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not run macro', type: 'error' });
    }
  };

  const deleteMacro = async (macro: Macro) => {
    try {
      await api.deleteMacro(macro.id);
      setMacros((m) => m.filter((x) => x.id !== macro.id));
      toast({ body: 'Saved reply deleted' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not delete saved reply', type: 'error' });
    }
  };

  const saveMacro = async () => {
    if (!macroName.trim()) return;
    try {
      const actions: Array<Record<string, unknown>> = [];
      if (macroResolve) actions.push({ type: 'resolve' });
      if (macroPriority) actions.push({ type: 'priority', priority: macroPriority });
      if (macroLabelId) actions.push({ type: 'label', labelId: macroLabelId });
      const res = await api.createMacro({ name: macroName.trim(), replyBody: macroReply, actions });
      setMacros((m) => [...m, res.macro]);
      setMacroName('');
      setMacroReply('');
      setMacroResolve(false);
      setMacroPriority('');
      setMacroLabelId('');
      toast({ body: 'Saved reply created' });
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
    onClose?.();
    const focus = () => {
      composerInputRef.current = document.querySelector<HTMLTextAreaElement>('[data-testid="inbox-composer"] textarea');
      composerInputRef.current?.focus();
      composerInputRef.current?.scrollIntoView({ block: 'nearest' });
    };
    if (onClose) window.setTimeout(focus, 0);
    else focus();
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
        ['instagram', detail.social.instagram],
        ['website', detail.social.website],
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
    if (key === 'website') return `https://${href}`;
    const base = SOCIAL_BASES[key];
    return base ? base + href.replace(/^@/, '') : href;
  };
  const identityProfileHref = (key: string, sourceId: string, handle?: string | null): string | undefined => {
    const id = (sourceId ?? '').trim();
    if (!id) return undefined;
    const digits = id.replace(/[^0-9]/g, '');
    const handleLike = /^[A-Za-z0-9_.-]+$/.test(id) && !/^\d+$/.test(id);
    switch (key) {
      // Page-scoped Facebook ids don't resolve to public profiles (dead
      // links) — only stored profile links are clickable for Facebook.
      case 'facebook':
        return undefined;
      case 'whatsapp':
        return digits.length >= 7 && !id.startsWith('mixpost:') ? `https://wa.me/${digits}` : undefined;
      case 'instagram': {
        const h = (handle ?? '').trim().replace(/^@/, '');
        if (h) return `https://www.instagram.com/${h}`;
        return handleLike ? `https://www.instagram.com/${id.replace(/^@/, '')}` : undefined;
      }
      case 'telegram': {
        const h = id.replace(/^@/, '').replace(/^tg-/, '');
        return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(h) ? `https://t.me/${h}` : undefined;
      }
      case 'twitter':
        return handleLike ? `https://x.com/${id.replace(/^@/, '')}` : undefined;
      case 'linkedin':
        return handleLike ? `https://www.linkedin.com/in/${id}` : undefined;
      case 'github':
        return handleLike ? `https://github.com/${id}` : undefined;
      case 'website':
        return undefined;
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
      // Website identities carry the widget visitor token, not a site URL —
      // only a known customer website (stored social.website) is linked.
      if (key === 'website') continue;
      if (!byKey.has(key)) {
        byKey.set(key, { key, href: identityProfileHref(key, idn.source_id, idn.handle), title: idn.channel_name ?? raw });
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
                  <span className="ccx-contact__fact-icon">{uiIcon('mail', 15)}</span>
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
                  <span className="ccx-contact__fact-value">
                    {countryFlag(detail.geoCountryCode, detail.location) && <span aria-hidden="true">{countryFlag(detail.geoCountryCode, detail.location)} </span>}
                    {formatLocation(detail.location)}
                  </span>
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
                  <a key={s.key} href={s.href} target="_blank" rel="noreferrer" className="ccx-contact__social-icon" title={s.key === 'website' ? 'Open customer website' : `Open ${s.key} profile`} data-testid={`contact-social-${s.key}`}>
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
                <TextInput autoComplete="off" label="Name" value={editName} onChange={setEditName} />
                <TextInput autoComplete="off" label="Email" value={editEmail} onChange={setEditEmail} />
                <TextInput autoComplete="off" label="Phone" value={editPhone} onChange={setEditPhone} />
                <TextInput autoComplete="off" label="Job title" value={editTitle} onChange={setEditTitle} placeholder="e.g. Founder, CEO" />
                <TextInput autoComplete="off" label="Company" value={editCompany} onChange={setEditCompany} />
                <TextInput autoComplete="off" label="Location" value={editLocation} onChange={setEditLocation} placeholder="City, Country" />
                <div className="ccx-contact__social-grid">
                  <TextInput autoComplete="off" label="Facebook" value={editSocial.facebook} onChange={(v) => setEditSocial((s) => ({ ...s, facebook: v }))} placeholder="handle or URL" />
                  <TextInput autoComplete="off" label="Twitter / X" value={editSocial.twitter} onChange={(v) => setEditSocial((s) => ({ ...s, twitter: v }))} placeholder="handle or URL" />
                  <TextInput autoComplete="off" label="LinkedIn" value={editSocial.linkedin} onChange={(v) => setEditSocial((s) => ({ ...s, linkedin: v }))} placeholder="handle or URL" />
                  <TextInput autoComplete="off" label="GitHub" value={editSocial.github} onChange={(v) => setEditSocial((s) => ({ ...s, github: v }))} placeholder="handle or URL" />
                  <TextInput autoComplete="off" label="Instagram" value={editSocial.instagram} onChange={(v) => setEditSocial((s) => ({ ...s, instagram: v }))} placeholder="@handle or URL" data-testid="contact-edit-instagram" />
                  <TextInput autoComplete="off" label="Website" value={editSocial.website} onChange={(v) => setEditSocial((s) => ({ ...s, website: v }))} placeholder="example.com or https://…" data-testid="contact-edit-website" />
                </div>
                <div className="ccx-contact__row">
                  <Button label="Save" variant="primary" size="sm" onClick={() => void saveEdit()} data-testid="contact-save" />
                  <Button label="Cancel" variant="ghost" size="sm" onClick={() => setEditing(false)} />
                </div>
              </div>
            )}

            {merging && (
              <div className="ccx-contact__edit" data-testid="contact-merge-form">
                <TextInput autoComplete="off" label="Search existing contacts" value={linkQuery} onChange={setLinkQuery} placeholder="Name, email or phone…" />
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
            {detail.conversations.length === 0 && <div className="ccx-contact__empty">No conversations yet.</div>}
            {detail.conversations.map((c) => {
              const current = c.id === conversationId;
              return (
                <button
                  key={c.id}
                  type="button"
                  className={`ccx-contact__convo${current ? ' is-current' : ''}`}
                  onClick={() => onGoConversation(c.id)}
                  aria-current={current ? 'true' : undefined}
                  data-testid={`contact-convo-${c.id}`}
                >
                  <span className="ccx-contact__convo-subject">
                    <span className="ccx-contact__convo-title">{c.subject || c.channel_name || c.channel_platform || 'Conversation'}</span>
                    {current && <span className="ccx-contact__convo-current">Current</span>}
                  </span>
                  <span className="ccx-contact__convo-meta">
                    {platformLabel(c.channel_platform)} · {c.status}
                    {c.last_message_at ? ` · ${new Date(c.last_message_at).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : ''}
                  </span>
                </button>
              );
            })}
            </>)}
          </div>

          {/* Notes timeline (Chatwoot ContactNotes parity) */}
          <div className="ccx-contact__section" data-testid="contact-notes">
            <button type="button" className={`ccx-contact__section-toggle${openSections.notes ? ' is-open' : ''}`} aria-expanded={!!openSections.notes} onClick={() => toggleSection('notes')} data-testid="contact-notes-toggle"><h4>Notes ({detail.notes.length})</h4><span className="ccx-contact__section-chevron">▸</span></button>
            {openSections.notes && (<>
            <div className="ccx-contact__note-form">
              <TextArea label="Add a note" value={noteBody} onChange={setNoteBody} placeholder="Internal note — never sent. Use @Name to mention a teammate or team." rows={3} data-testid="contact-note-input" />
              <Button label="Add note" variant="primary" size="sm" onClick={() => void addNote()} data-testid="contact-note-add" isDisabled={!noteBody.trim()} />
            </div>
            {detail.notes.map((n) => (
              <div className="ccx-contact__note" key={n.id}>
                <div className="ccx-contact__note-body">{n.body}</div>
                <div className="ccx-contact__note-meta">{new Date(n.created_at).toLocaleString()}</div>
              </div>
            ))}
            </>)}
          </div>

          {/* Saved replies (macros): reply text + actions applied on run */}
          <div className="ccx-contact__section" data-testid="contact-macros">
            <button type="button" className={`ccx-contact__section-toggle${openSections.macros ? ' is-open' : ''}`} aria-expanded={!!openSections.macros} onClick={() => toggleSection('macros')} data-testid="contact-macros-toggle"><h4>Saved replies ({macros.length})</h4><span className="ccx-contact__section-chevron">▸</span></button>
            {openSections.macros && (<>
            <div className="ccx-contact__note-form">
              <TextInput autoComplete="off" label="Name" value={macroName} onChange={setMacroName} placeholder="e.g. Refund approved" data-testid="macro-name" />
              <TextArea label="Reply text" value={macroReply} onChange={setMacroReply} placeholder="Message dropped into the composer when run…" rows={3} data-testid="macro-reply" />
              <label className="ccx-notifications__pref">
                <input type="checkbox" checked={macroResolve} onChange={(e) => setMacroResolve(e.target.checked)} data-testid="macro-resolve" />
                <span className="ccx-notifications__pref-text"><strong>Resolve conversation</strong><span>Also sends the CSAT survey like a manual resolve.</span></span>
              </label>
              <div className="ccx-contact__row">
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Priority</span>
                  <select className="ccx-templates__wa-select" value={macroPriority} onChange={(e) => setMacroPriority(e.target.value)} data-testid="macro-priority">
                    <option value="">No change</option>
                    <option value="low">Low</option>
                    <option value="normal">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </label>
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Label</span>
                  <select className="ccx-templates__wa-select" value={macroLabelId} onChange={(e) => setMacroLabelId(e.target.value)} data-testid="macro-label">
                    <option value="">No label</option>
                    {macroLabels.map((l) => (<option key={l.id} value={l.id}>{l.name}</option>))}
                  </select>
                </label>
              </div>
              <Button label="Save saved reply" variant="primary" size="sm" onClick={() => void saveMacro()} data-testid="macro-save" isDisabled={!macroName.trim()} />
            </div>
            {macros.map((m) => (
              <div className="ccx-contact__macro" key={m.id}>
                <span className="ccx-contact__macro-name">{m.name}</span>
                <span className="ccx-contact__macro-actions">
                  <Button label="Run" variant="ghost" size="sm" onClick={() => void runMacro(m)} data-testid={`macro-run-${m.id}`} />
                  <Button label="Delete" variant="ghost" size="sm" onClick={() => void deleteMacro(m)} data-testid={`macro-delete-${m.id}`} />
                </span>
              </div>
            ))}
            {macros.length === 0 && <div className="ccx-contact__empty">No saved replies yet — create one above (reply text + actions like resolve, priority, labels).</div>}
            </>)}
          </div>
        </>
      )}
    </div>
  );
}
