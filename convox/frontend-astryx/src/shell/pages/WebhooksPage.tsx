/**
 * Webhooks (AllPost parity).
 *
 * Table of outgoing webhooks (Name / Callback URL / Status) with a create
 * form: Name, Callback URL, Method, Content-Type, Max attempts, Status,
 * optional Secret (HMAC-signed deliveries), and an Events checklist with
 * ConvoCX's real event set. Recent deliveries per webhook.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogHeader,
  Layout,
  LayoutContent,
  TextInput,
  useToast,
} from '@astryxdesign/core';
import { api } from '../../inbox/api';
import './pages.css';

const EVENTS: { key: string; label: string }[] = [
  { key: 'conversation.created', label: 'Conversation Created' },
  { key: 'message.sent', label: 'Message Sent' },
  { key: 'message.received', label: 'Message Received' },
  { key: 'conversation.resolved', label: 'Conversation Resolved' },
  { key: 'campaign.sent', label: 'Campaign Sent' },
  { key: 'channel.connected', label: 'Channel Connected' },
  { key: 'channel.deleted', label: 'Channel Deleted' },
];

interface Webhook {
  id: string;
  name: string;
  url: string;
  method: string;
  contentType: string;
  maxAttempts: number;
  active: boolean;
  hasSecret: boolean;
  events: string[];
}

export interface WebhooksPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function WebhooksPage(_props: WebhooksPageProps) {
  const toast = useToast();
  const [webhooks, setWebhooks] = useState<Webhook[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftUrl, setDraftUrl] = useState('');
  const [draftMethod, setDraftMethod] = useState('POST');
  const [draftContentType, setDraftContentType] = useState('application/json');
  const [draftMaxAttempts, setDraftMaxAttempts] = useState('3');
  const [draftActive, setDraftActive] = useState(true);
  const [draftSecret, setDraftSecret] = useState('');
  const [draftEvents, setDraftEvents] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const [viewing, setViewing] = useState<Webhook | null>(null);
  const [deliveries, setDeliveries] = useState<{ id: string; event: string; status: string; error: string | null; created_at: string }[]>([]);
  const [deleting, setDeleting] = useState<Webhook | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { webhooks: rows } = await api.listOutgoingWebhooks();
      setWebhooks(rows ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load webhooks');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const create = async () => {
    if (!draftName.trim() || !draftUrl.trim()) {
      toast({ body: 'Name and Callback URL are required', type: 'error' });
      return;
    }
    setSaving(true);
    try {
      await api.createOutgoingWebhook({
        name: draftName.trim(),
        url: draftUrl.trim(),
        method: draftMethod,
        contentType: draftContentType,
        maxAttempts: Number(draftMaxAttempts) || 3,
        active: draftActive,
        secret: draftSecret || undefined,
        events: draftEvents,
      });
      toast({ body: 'Webhook created' });
      setCreateOpen(false);
      setDraftName('');
      setDraftUrl('');
      setDraftEvents([]);
      setDraftSecret('');
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Create failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (w: Webhook) => {
    try {
      await api.updateOutgoingWebhook(w.id, { active: !w.active });
      toast({ body: !w.active ? 'Webhook activated' : 'Webhook paused' });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Update failed', type: 'error' });
    }
  };

  const destroy = async () => {
    if (!deleting) return;
    try {
      await api.deleteOutgoingWebhook(deleting.id);
      toast({ body: `${deleting.name} deleted` });
      setDeleting(null);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Delete failed', type: 'error' });
      setDeleting(null);
    }
  };

  const openDeliveries = async (w: Webhook) => {
    setViewing(w);
    setDeliveries([]);
    try {
      const { deliveries: rows } = await api.outgoingWebhookDeliveries(w.id);
      setDeliveries(rows ?? []);
    } catch {
      setDeliveries([]);
    }
  };

  return (
    <div className="ccx-templates">
      <div className="ccx-channels__toolbar">
        <Button label="Create webhook" variant="primary" onClick={() => setCreateOpen(true)} data-testid="webhooks-create" />
      </div>

      {loading ? (
        <div className="ccx-channels__state" data-testid="webhooks-loading">Loading webhooks…</div>
      ) : error ? (
        <div className="ccx-channels__state ccx-channels__state--error" data-testid="webhooks-error">
          {error}
          <Button label="Retry" variant="ghost" onClick={() => void load()} />
        </div>
      ) : webhooks.length === 0 ? (
        <div className="ccx-channels__state" data-testid="webhooks-empty">
          No webhooks yet — create one to push conversation and campaign events to your systems.
        </div>
      ) : (
        <table className="ccx-webhooks__table" data-testid="webhooks-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Callback URL</th>
              <th>Status</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {webhooks.map((w) => (
              <tr key={w.id} data-testid="webhooks-row">
                <td className="ccx-webhooks__name">{w.name}</td>
                <td className="ccx-webhooks__url">{w.url}</td>
                <td>
                  <button
                    type="button"
                    className={`ccx-webhooks__status${w.active ? ' ccx-webhooks__status--on' : ''}`}
                    onClick={() => void toggleActive(w)}
                    data-testid={`webhooks-status-${w.id}`}
                  >
                    {w.active ? 'Active' : 'Paused'}
                  </button>
                </td>
                <td className="ccx-webhooks__actions">
                  <Button label={`Deliveries for ${w.name}`} variant="ghost" size="sm" onClick={() => void openDeliveries(w)} data-testid={`webhooks-deliveries-${w.id}`} />
                  <Button label={`Delete ${w.name}`} variant="ghost" size="sm" onClick={() => setDeleting(w)} data-testid={`webhooks-delete-${w.id}`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <Dialog isOpen={createOpen} onOpenChange={setCreateOpen} width={560}>
        <Layout
          header={<DialogHeader title="Create webhook" onOpenChange={() => setCreateOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                <h3 className="ccx-webhooks__section-title">Details</h3>
                <TextInput label="Name *" value={draftName} onChange={setDraftName} data-testid="webhooks-name-input" />
                <TextInput label="Callback URL *" placeholder="https://example.com/webhook" value={draftUrl} onChange={setDraftUrl} data-testid="webhooks-url-input" />
                <div className="ccx-templates__editor-row">
                  <label className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Method</span>
                    <select className="ccx-templates__wa-select" value={draftMethod} onChange={(e) => setDraftMethod(e.target.value)} data-testid="webhooks-method-input">
                      <option>POST</option>
                      <option>PUT</option>
                    </select>
                  </label>
                  <label className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Content-Type</span>
                    <select className="ccx-templates__wa-select" value={draftContentType} onChange={(e) => setDraftContentType(e.target.value)} data-testid="webhooks-contenttype-input">
                      <option>application/json</option>
                    </select>
                  </label>
                  <label className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Max attempts</span>
                    <select className="ccx-templates__wa-select" value={draftMaxAttempts} onChange={(e) => setDraftMaxAttempts(e.target.value)} data-testid="webhooks-attempts-input">
                      {['1', '2', '3', '5', '10'].map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </label>
                </div>
                <label className="ccx-notifications__pref" data-testid="webhooks-active-input">
                  <input type="checkbox" checked={draftActive} onChange={(e) => setDraftActive(e.target.checked)} />
                  <span className="ccx-notifications__pref-text"><strong>Status</strong><span>Active — start delivering immediately</span></span>
                </label>

                <h3 className="ccx-webhooks__section-title">Security</h3>
                <TextInput label="Secret (optional)" type="password" placeholder="Signs deliveries with X-ConvoCX-Signature" value={draftSecret} onChange={setDraftSecret} data-testid="webhooks-secret-input" />

                <h3 className="ccx-webhooks__section-title">Events</h3>
                <div className="ccx-webhooks__events" data-testid="webhooks-events">
                  {EVENTS.map((e) => (
                    <label className="ccx-notifications__pref" key={e.key} data-testid={`webhooks-event-${e.key}`}>
                      <input
                        type="checkbox"
                        checked={draftEvents.includes(e.key)}
                        onChange={(ev) => setDraftEvents((prev) => (ev.target.checked ? [...prev, e.key] : prev.filter((x) => x !== e.key)))}
                      />
                      <span className="ccx-notifications__pref-text"><strong>{e.label}</strong></span>
                    </label>
                  ))}
                </div>

                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setCreateOpen(false)} />
                  <Button label="Create" variant="primary" isDisabled={saving} onClick={() => void create()} data-testid="webhooks-save" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      <Dialog isOpen={viewing != null} onOpenChange={(o) => !o && setViewing(null)} width={560}>
        <Layout
          header={<DialogHeader title={`Deliveries — ${viewing?.name ?? ''}`} onOpenChange={() => setViewing(null)} />}
          content={
            <LayoutContent>
              <div className="ccx-templates__editor">
                {deliveries.length === 0 ? (
                  <div className="ccx-channels__state" data-testid="webhooks-deliveries-empty">No deliveries yet — events fire as conversations and campaigns happen.</div>
                ) : (
                  <div className="ccx-integrations__events" data-testid="webhooks-deliveries-list">
                    {deliveries.map((d) => (
                      <div className="ccx-integrations__event" key={d.id}>
                        <span className={`ccx-integrations__status${d.status === 'delivered' ? ' ccx-integrations__status--on' : ''}`}>{d.status}</span>
                        <code>{d.event}{d.error ? ` — ${d.error}` : ''}</code>
                        <span>{new Date(d.created_at).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      <Dialog isOpen={deleting != null} onOpenChange={(o) => !o && setDeleting(null)}>
        <Layout
          header={<DialogHeader title={`Delete ${deleting?.name ?? 'webhook'}?`} onOpenChange={() => setDeleting(null)} />}
          content={
            <LayoutContent>
              <div className="ccx-channels__dialog-body">
                <p className="ccx-channels__cred-desc">This removes the webhook and its delivery log. Your systems will stop receiving events.</p>
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setDeleting(null)} />
                  <Button label="Delete" variant="destructive" onClick={() => void destroy()} data-testid="webhooks-delete-confirm" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>
    </div>
  );
}
