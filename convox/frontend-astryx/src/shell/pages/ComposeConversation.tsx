/**
 * "+ New conversation" compose dialog (shared by the sidebar button and the
 * Channels page card menu).
 *
 * Self-contained: loads connected channels + platform recipient fields when
 * opened. The backend delivers the first message through the channel's real
 * send path (Gmail, SMTP, WhatsApp Cloud API, Telegram Bot, local widget).
 */
import { useEffect, useState } from 'react';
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
import { approvedTemplates, buildTemplateComponents, templateVarCount, type WaTemplateLike } from '../../inbox/whatsappTemplates';
import './pages.css';

export interface ComposeConversationProps {
  open: boolean;
  /** Preselected channel id (e.g. from a Channels card menu). */
  initialChannelId?: string;
  /** Prefilled message body (e.g. Web Share Target text shared into the inbox). */
  initialBody?: string;
  onOpenChange: (open: boolean) => void;
}

export function ComposeConversationDialog({ open, initialChannelId, initialBody, onOpenChange }: ComposeConversationProps) {
  const toast = useToast();
  const [channels, setChannels] = useState<{ id: string; name: string; platform: string }[]>([]);
  const [platforms, setPlatforms] = useState<Map<string, string>>(new Map());
  const [channelId, setChannelId] = useState('');
  const [recipient, setRecipient] = useState<Record<string, string>>({});
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [waTemplates, setWaTemplates] = useState<WaTemplateLike[]>([]);
  const [waTemplateName, setWaTemplateName] = useState('');
  const [waTemplateVars, setWaTemplateVars] = useState<Record<number, string>>({});
  const [contactQuery, setContactQuery] = useState('');
  const [contactResults, setContactResults] = useState<Array<{ id: string; name: string; email?: string | null; phone?: string | null }>>([]);
  const [contactSearching, setContactSearching] = useState(false);
  const [selectedContact, setSelectedContact] = useState<{ id: string; name: string; email?: string | null; phone?: string | null } | null>(null);
  const [contactError, setContactError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setChannelId(initialChannelId ?? '');
    setRecipient({});
    setSubject('');
    setBody(initialBody ?? '');
    setContactQuery('');
    setContactResults([]);
    setSelectedContact(null);
    setContactError(null);
    void (async () => {
      try {
        const [{ channels: chs }, { platforms: pfs }] = await Promise.all([api.listChannels(), api.listPlatforms()]);
        const connected = (chs ?? []).filter((c) => c.connectionStatus === 'connected');
        setChannels(connected.map((c) => ({ id: c.id, name: c.name, platform: c.platform })));
        setPlatforms(new Map(pfs.map((p) => [p.id, p.name])));
        setChannelId(initialChannelId ?? connected[0]?.id ?? '');
      } catch {
        setChannels([]);
      }
    })();
  }, [open, initialChannelId, initialBody]);

  // Existing CRM contact search (debounced) — pick a person to prefill the
  // recipient fields, or keep typing them manually below.
  useEffect(() => {
    if (!open) return;
    const q = contactQuery.trim();
    if (q.length < 2) { setContactResults([]); return; }
    let cancelled = false;
    setContactSearching(true);
    const timer = setTimeout(() => {
      api.listContacts(q)
        .then(({ contacts }) => { if (!cancelled) { setContactResults(contacts.slice(0, 8)); setContactError(null); } })
        .catch(() => { if (!cancelled) { setContactResults([]); setContactError('Could not search contacts'); } })
        .finally(() => { if (!cancelled) setContactSearching(false); });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [contactQuery, open]);

  const pickContact = (c: { id: string; name: string; email?: string | null; phone?: string | null }) => {
    setSelectedContact(c);
    setRecipient({ name: c.name || '', email: c.email ?? '', phone: c.phone ?? '' });
    setContactResults([]);
    setContactQuery('');
  };

  const platform = channels.find((c) => c.id === channelId)?.platform;
  const isWhatsApp = platform === 'whatsapp';
  const selectedWaTemplate = waTemplates.find((x) => x.name === waTemplateName) ?? null;
  const waVarCount = templateVarCount(selectedWaTemplate);

  // WhatsApp: a new conversation always starts outside the 24h window, so
  // an approved template is required as the first message.
  useEffect(() => {
    if (!open || !isWhatsApp || !channelId) {
      setWaTemplates([]);
      setWaTemplateName('');
      setWaTemplateVars({});
      return;
    }
    let cancelled = false;
    api.listWhatsAppTemplates(channelId)
      .then((r) => {
        if (cancelled) return;
        const list = approvedTemplates((r.templates ?? []) as WaTemplateLike[]);
        setWaTemplates(list);
        setWaTemplateName(list[0]?.name ?? '');
        setWaTemplateVars({});
      })
      .catch(() => { if (!cancelled) setWaTemplates([]); });
    return () => { cancelled = true; };
  }, [open, isWhatsApp, channelId]);
  const showEmail = platform === 'email';
  const showPhone = platform === 'whatsapp' || platform === 'sms' || platform === 'voice';
  const showExternal = ['telegram', 'facebook', 'instagram', 'tiktok', 'twitter', 'linkedin'].includes(platform ?? '');

  const submit = async () => {
    if (!channelId) {
      toast({ body: 'Pick a channel first', type: 'error' });
      return;
    }
    if (isWhatsApp && !waTemplateName) {
      toast({ body: waTemplates.length === 0 ? 'No approved WhatsApp templates on this channel — approve one in Meta Business Suite first, then start the conversation with it.' : 'Pick an approved WhatsApp template — new WhatsApp conversations must start with a template (24-hour rule).', type: 'error' });
      return;
    }
    if (!body.trim() && !(isWhatsApp && waTemplateName)) {
      toast({ body: 'Write a message first', type: 'error' });
      return;
    }
    setSaving(true);
    try {
      const { conversation } = await api.createConversation({
        channelId,
        recipient: {
          name: recipient.name || undefined,
          email: recipient.email || undefined,
          phone: recipient.phone || undefined,
          externalId: recipient.externalId || undefined,
        },
        subject: subject || undefined,
        body: body.trim() || (waTemplateName ? `Template: ${waTemplateName}` : ''),
        ...(isWhatsApp && waTemplateName
          ? { template: { name: waTemplateName, language: selectedWaTemplate?.language || 'en_US', components: buildTemplateComponents(selectedWaTemplate, waTemplateVars) } }
          : {}),
      });
      toast({ body: 'Conversation started — the message is on its way' });
      onOpenChange(false);
      // Open the inbox on the fresh thread.
      sessionStorage.setItem('convox_open_conversation', conversation.id);
      if (window.location.hash !== '#/inbox') window.location.hash = '#/inbox';
      else window.location.reload();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not start conversation', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog isOpen={open} onOpenChange={onOpenChange} width={520}>
      <Layout
        header={<DialogHeader title="New conversation" onOpenChange={() => onOpenChange(false)} />}
        content={
          <LayoutContent>
            <div className="ccx-channels__cred-form" data-testid="compose-dialog">
              <label className="ccx-templates__field">
                <span className="ccx-templates__field-label">Channel</span>
                <select
                  className="ccx-templates__wa-select"
                  value={channelId}
                  onChange={(e) => setChannelId(e.target.value)}
                  data-testid="compose-channel"
                >
                  <option value="">Select a channel…</option>
                  {channels.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} ({platforms.get(c.platform) ?? c.platform})</option>
                  ))}
                </select>
              </label>
              <div data-testid="compose-contact-picker">
                <TextInput autoComplete="off" label="Use an existing CRM contact (search)" value={contactQuery} onChange={setContactQuery} placeholder="Search name, email or phone…" data-testid="compose-contact-search" />
                {contactSearching && <p className="ccx-channels__cred-desc">Searching contacts…</p>}
                {contactError && <p className="ccx-channels__cred-desc">{contactError}</p>}
                {contactResults.length > 0 && (
                  <div data-testid="compose-contact-results">
                    {contactResults.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="ccx-channels__card"
                        style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 10px', marginBottom: 4 }}
                        onClick={() => pickContact(c)}
                        data-testid={`compose-contact-result-${c.id}`}
                      >
                        <strong>{c.name}</strong> <span className="ccx-channels__cred-desc">{[c.email, c.phone].filter(Boolean).join(' · ')}</span>
                      </button>
                    ))}
                  </div>
                )}
                {selectedContact && (
                  <p className="ccx-channels__cred-desc" data-testid="compose-contact-selected">
                    CRM contact: <strong>{selectedContact.name}</strong> ({[selectedContact.email, selectedContact.phone].filter(Boolean).join(' · ')})
                    {' '}<Button label="Clear" variant="ghost" size="sm" onClick={() => { setSelectedContact(null); setRecipient({}); }} data-testid="compose-contact-clear" />
                  </p>
                )}
              </div>
              <TextInput autoComplete="off" label="Recipient name (optional)" value={recipient.name ?? ''} onChange={(v) => setRecipient((p) => ({ ...p, name: v }))} data-testid="compose-recipient-name" />
              {showEmail && <TextInput autoComplete="off" label="Recipient email *" type="email" value={recipient.email ?? ''} onChange={(v) => setRecipient((p) => ({ ...p, email: v }))} data-testid="compose-recipient-email" />}
              {showPhone && <TextInput autoComplete="off" label="Recipient phone *" value={recipient.phone ?? ''} onChange={(v) => setRecipient((p) => ({ ...p, phone: v }))} data-testid="compose-recipient-phone" />}
              {showExternal && <TextInput autoComplete="off" label="Recipient chat / user ID *" value={recipient.externalId ?? ''} onChange={(v) => setRecipient((p) => ({ ...p, externalId: v }))} data-testid="compose-recipient-external" />}
              {showEmail && <TextInput autoComplete="off" label="Subject" value={subject} onChange={setSubject} data-testid="compose-subject" />}
              {isWhatsApp && (
                <>
                  <label className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Template (required — starts the conversation)</span>
                    <select
                      className="ccx-templates__wa-select"
                      value={waTemplateName}
                      onChange={(e) => { setWaTemplateName(e.target.value); setWaTemplateVars({}); }}
                      data-testid="compose-wa-template"
                    >
                      <option value="">Select an approved template…</option>
                      {waTemplates.map((tpl) => (
                        <option key={tpl.name} value={tpl.name}>{tpl.name} ({tpl.language || 'en_US'})</option>
                      ))}
                    </select>
                  </label>
                  <p className="ccx-channels__cred-desc" data-testid="compose-wa-note">
                    {waTemplates.length === 0
                      ? 'No approved templates found on this channel yet — create and approve one in Meta Business Suite, then it will appear here.'
                      : 'WhatsApp only allows template messages to start a conversation. The customer’s reply opens the free-form 24-hour window.'}
                  </p>
                  {waVarCount > 0 && (
                    <div className="ccx-composer__tpl-vars" data-testid="compose-wa-vars">
                      {Array.from({ length: waVarCount }, (_, i) => i + 1).map((n) => (
                        <TextInput
                          key={n}
                          autoComplete="off"
                          label={`{{${n}}}`}
                          value={waTemplateVars[n] ?? ''}
                          onChange={(v) => setWaTemplateVars((prev) => ({ ...prev, [n]: v }))}
                          data-testid={`compose-wa-var-${n}`}
                        />
                      ))}
                    </div>
                  )}
                </>
              )}
              <TextArea label={isWhatsApp ? 'Message preview (optional note)' : 'Message'} value={body} onChange={(v) => setBody(v)} data-testid="compose-body" />
              <div className="ccx-channels__cred-actions">
                <Button label="Cancel" variant="ghost" onClick={() => onOpenChange(false)} />
                <Button label="Start conversation" variant="primary" isDisabled={saving} onClick={() => void submit()} data-testid="compose-submit" />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>
  );
}
