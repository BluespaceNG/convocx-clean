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
import './pages.css';

export interface ComposeConversationProps {
  open: boolean;
  /** Preselected channel id (e.g. from a Channels card menu). */
  initialChannelId?: string;
  onOpenChange: (open: boolean) => void;
}

export function ComposeConversationDialog({ open, initialChannelId, onOpenChange }: ComposeConversationProps) {
  const toast = useToast();
  const [channels, setChannels] = useState<{ id: string; name: string; platform: string }[]>([]);
  const [platforms, setPlatforms] = useState<Map<string, string>>(new Map());
  const [channelId, setChannelId] = useState('');
  const [recipient, setRecipient] = useState<Record<string, string>>({});
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setChannelId(initialChannelId ?? '');
    setRecipient({});
    setSubject('');
    setBody('');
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialChannelId]);

  const platform = channels.find((c) => c.id === channelId)?.platform;
  const showEmail = platform === 'email';
  const showPhone = platform === 'whatsapp' || platform === 'sms' || platform === 'voice';
  const showExternal = ['telegram', 'facebook', 'instagram', 'tiktok', 'twitter', 'linkedin'].includes(platform ?? '');

  const submit = async () => {
    if (!channelId || !body.trim()) {
      toast({ body: 'Pick a channel and write a message', type: 'error' });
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
        body: body.trim(),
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
              <TextInput label="Recipient name (optional)" value={recipient.name ?? ''} onChange={(v) => setRecipient((p) => ({ ...p, name: v }))} data-testid="compose-recipient-name" />
              {showEmail && <TextInput label="Recipient email *" type="email" value={recipient.email ?? ''} onChange={(v) => setRecipient((p) => ({ ...p, email: v }))} data-testid="compose-recipient-email" />}
              {showPhone && <TextInput label="Recipient phone *" value={recipient.phone ?? ''} onChange={(v) => setRecipient((p) => ({ ...p, phone: v }))} data-testid="compose-recipient-phone" />}
              {showExternal && <TextInput label="Recipient chat / user ID *" value={recipient.externalId ?? ''} onChange={(v) => setRecipient((p) => ({ ...p, externalId: v }))} data-testid="compose-recipient-external" />}
              {showEmail && <TextInput label="Subject" value={subject} onChange={setSubject} data-testid="compose-subject" />}
              <TextArea label="Message" value={body} onChange={(v) => setBody(v)} data-testid="compose-body" />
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
