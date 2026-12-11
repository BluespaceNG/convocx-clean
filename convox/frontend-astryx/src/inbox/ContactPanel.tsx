// ConvoCX unified inbox — contact panel (4th pane, Chatwoot ContactPanel parity).
// The unified person behind the selected conversation: profile, channels,
// cross-channel conversation history, contact notes, link/unlink, macros.

import { useCallback, useEffect, useState } from 'react';
import { Avatar, Button, TextInput, useToast } from '@astryxdesign/core';
import { api } from './api';
import { platformIcon } from '../brand/platformIcons';
import type { ContactDetail, Macro } from './types';

interface ContactPanelProps {
  conversationId: string | null;
  accountName?: string;
  onGoConversation: (id: string) => void;
  onContactResolved?: (contactId: string) => void;
}

export function ContactPanel({ conversationId, onGoConversation }: ContactPanelProps) {
  const toast = useToast();
  const [detail, setDetail] = useState<ContactDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [noteBody, setNoteBody] = useState('');
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [linkId, setLinkId] = useState('');
  const [macros, setMacros] = useState<Macro[]>([]);
  const [macroName, setMacroName] = useState('');

  const load = useCallback(async () => {
    if (!conversationId) {
      setDetail(null);
      return;
    }
    setLoading(true);
    try {
      const res = await api.contactForConversation(conversationId);
      setDetail({ ...res.contact, identities: res.identities, conversations: res.conversations, notes: res.notes });
      setEditName(res.contact.name ?? '');
      setEditEmail(res.contact.email ?? '');
      setEditPhone(res.contact.phone ?? '');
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
      });
      setDetail((d) => {
        if (!d) return d;
        const { identities, conversations, ...rest } = res.contact as unknown as Record<string, unknown>;
        void identities;
        void conversations;
        return { ...d, ...(rest as Partial<typeof d>) };
      });
      setEditing(false);
      toast({ body: 'Contact updated' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not update contact', type: 'error' });
    }
  };

  const linkContact = async () => {
    if (!detail || !linkId.trim()) return;
    try {
      const res = await api.linkContacts(detail.id, linkId.trim());
      toast({ body: 'Contacts linked — one person now' });
      setLinkId('');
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

  const runMacro = async (macro: Macro) => {
    if (!conversationId) return;
    try {
      const res = await api.runMacro(macro.id, conversationId);
      void res;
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

  if (!conversationId) {
    return <div className="ccx-inbox__contact" data-testid="inbox-contact" />;
  }

  return (
    <div className="ccx-inbox__contact" data-testid="inbox-contact">
      {loading && <div className="ccx-contact__state">Loading contact…</div>}
      {!loading && !detail && <div className="ccx-contact__state">No contact yet.</div>}
      {detail && (
        <>
          {/* Identity header (Chatwoot ContactInfo parity) */}
          <div className="ccx-contact__head">
            <Avatar name={detail.name || 'Unknown'} size="lg" />
            <div className="ccx-contact__id">
              <div className="ccx-contact__name" data-testid="contact-name">{detail.name}</div>
              {detail.email && <div className="ccx-contact__line" data-testid="contact-email">{detail.email}</div>}
              {detail.phone && <div className="ccx-contact__line">{detail.phone}</div>}
              {!editing && (
                <Button label="Edit" variant="ghost" size="sm" onClick={() => setEditing(true)} data-testid="contact-edit" />
              )}
            </div>
          </div>

          {editing && (
            <div className="ccx-contact__edit" data-testid="contact-edit-form">
              <TextInput label="Name" value={editName} onChange={setEditName} />
              <TextInput label="Email" value={editEmail} onChange={setEditEmail} />
              <TextInput label="Phone" value={editPhone} onChange={setEditPhone} />
              <div className="ccx-contact__row">
                <Button label="Save" variant="primary" size="sm" onClick={() => void saveEdit()} data-testid="contact-save" />
                <Button label="Cancel" variant="ghost" size="sm" onClick={() => setEditing(false)} />
              </div>
            </div>
          )}

          {/* Channels (one person, many channels — Chatwoot inboxes parity) */}
          <div className="ccx-contact__section" data-testid="contact-channels">
            <h4>Channels ({detail.identities.length})</h4>
            {detail.identities.length === 0 && <div className="ccx-contact__empty">No linked channels yet.</div>}
            {detail.identities.map((idn, i) => (
              <div className="ccx-contact__identity" key={`${idn.channel_id ?? 'none'}-${idn.source_id}-${i}`}>
                <span
                  className="ccx-contact__badge"
                  style={{ color: platformIcon(idn.channel_platform ?? idn.provider).color }}
                  aria-hidden="true"
                >
                  {platformIcon(idn.channel_platform ?? idn.provider).icon}
                </span>
                <span className="ccx-contact__identity-name" title={idn.channel_name ?? undefined}>
                  {idn.channel_name ?? idn.provider} · <span className="ccx-contact__mono">{idn.source_id.slice(0, 24)}</span>
                </span>
              </div>
            ))}
          </div>

          {/* Manual link (merge two contact cards into one person) */}
          <div className="ccx-contact__section">
            <h4>Link contact</h4>
            <div className="ccx-contact__row">
              <TextInput label="Other contact ID" value={linkId} onChange={setLinkId} placeholder="Paste contact id" />
              <Button label="Link" variant="ghost" size="sm" onClick={() => void linkContact()} data-testid="contact-link" isDisabled={!linkId.trim()} />
            </div>
            <p className="ccx-contact__hint">Find IDs in Contacts &amp; CRM. Linking merges both cards into this person — conversations stay put.</p>
          </div>

          {/* Cross-channel history (Chatwoot PreviousConversation parity) */}
          <div className="ccx-contact__section" data-testid="contact-history">
            <h4>Conversations ({detail.conversations.length})</h4>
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
          </div>

          {/* Notes timeline (Chatwoot ContactNotes parity) */}
          <div className="ccx-contact__section" data-testid="contact-notes">
            <h4>Notes ({detail.notes.length})</h4>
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
          </div>

          {/* Macros (one-click reply + actions) */}
          <div className="ccx-contact__section" data-testid="contact-macros">
            <h4>Macros ({macros.length})</h4>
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
          </div>
        </>
      )}
    </div>
  );
}
