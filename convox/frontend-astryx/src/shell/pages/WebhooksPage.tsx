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
  lastDelivery?: { status: string; responseCode: number | null; createdAt: string | null } | null;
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
  const [deliveries, setDeliveries] = useState<{ id: string; event: string; status: string; response_code: number | null; response_body: string | null; error: string | null; attempt: number; payload: string | null; created_at: string }[]>([]);
  const [deliveryTab, setDeliveryTab] = useState<'all' | 'delivered' | 'failed'>('all');
  const [selectedDelivery, setSelectedDelivery] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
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

  const sendTest = async (w: Webhook) => {
    setTestingId(w.id);
    try {
      const res = await api.testOutgoingWebhook(w.id);
      const ok = res.delivery?.status === 'delivered';
      toast({ body: ok ? `Test delivered to ${w.name} (HTTP ${res.delivery.response_code ?? 200})` : `Test failed: ${res.delivery?.error || `HTTP ${res.delivery?.response_code ?? 'error'}`}`, type: ok ? 'info' : 'error' });
      await load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Test delivery failed', type: 'error' });
    } finally {
      setTestingId(null);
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

  const loadDeliveries = async (w: Webhook, tab: 'all' | 'delivered' | 'failed') => {
    try {
      const { deliveries: rows } = await api.outgoingWebhookDeliveries(w.id, tab === 'all' ? undefined : tab);
      setDeliveries(rows ?? []);
      setSelectedDelivery((prev) => (prev && (rows ?? []).some((r) => r.id === prev) ? prev : (rows?.[0]?.id ?? null)));
    } catch {
      setDeliveries([]);
    }
  };

  const openDeliveries = async (w: Webhook) => {
    setViewing(w);
    setDeliveries([]);
    setDeliveryTab('all');
    setSelectedDelivery(null);
    await loadDeliveries(w, 'all');
  };

  const resendDelivery = async (deliveryId: string) => {
    if (!viewing) return;
    setResending(true);
    try {
      await api.resendWebhookDelivery(viewing.id, deliveryId);
      toast({ body: 'Delivery resent' });
      await loadDeliveries(viewing, deliveryTab);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Resend failed', type: 'error' });
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="ccx-templates ccx-page">
      <div className="ccx-page__header" data-testid="ccx-templates-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Webhooks</h1>
          <p className="ccx-page__desc">Outbound event deliveries.</p>
        </div>
      </div>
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
              <td className="ccx-webhooks__name">
                <span
                  className={`ccx-webhooks__dot${w.lastDelivery ? (w.lastDelivery.status === 'delivered' ? ' is-ok' : ' is-fail') : ''}`}
                  title={w.lastDelivery ? `Last delivery: ${w.lastDelivery.status}${w.lastDelivery.responseCode ? ` (HTTP ${w.lastDelivery.responseCode})` : ''}${w.lastDelivery.createdAt ? ` · ${new Date(w.lastDelivery.createdAt).toLocaleString()}` : ''}` : 'No deliveries yet'}
                  data-testid={`webhooks-last-status-${w.id}`}
                />
                {w.name}
              </td>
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
                <Button label={testingId === w.id ? 'Sending…' : `Send test for ${w.name}`} variant="ghost" size="sm" isDisabled={testingId === w.id} onClick={() => void sendTest(w)} data-testid={`webhooks-test-${w.id}`} />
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
              <TextInput autoComplete="off" label="Name *" value={draftName} onChange={setDraftName} data-testid="webhooks-name-input" />
              <TextInput autoComplete="off" label="Callback URL *" placeholder="https://example.com/webhook" value={draftUrl} onChange={setDraftUrl} data-testid="webhooks-url-input" />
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
              <TextInput autoComplete="new-password" label="Secret (optional)" type="password" placeholder="Signs deliveries with X-ConvoCX-Signature" value={draftSecret} onChange={setDraftSecret} data-testid="webhooks-secret-input" />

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

    <Dialog isOpen={viewing != null} onOpenChange={(o) => !o && setViewing(null)} width={760}>
      <Layout
        header={<DialogHeader title={`Deliveries — ${viewing?.name ?? ''}`} onOpenChange={() => setViewing(null)} />}
        content={
          <LayoutContent>
            <div className="ccx-templates__editor">
              <div className="ccx-templates__tabs" data-testid="webhooks-deliveries-tabs">
                {([['all', 'All'], ['delivered', 'Succeeded'], ['failed', 'Failed']] as const).map(([k, label]) => (
                  <button key={k} type="button" className={deliveryTab === k ? 'is-active' : ''} onClick={() => { setDeliveryTab(k); if (viewing) void loadDeliveries(viewing, k); }} data-testid={`webhooks-deliveries-tab-${k}`}>{label}</button>
                ))}
              </div>
              {deliveries.length === 0 ? (
                <div className="ccx-channels__state" data-testid="webhooks-deliveries-empty">No deliveries yet — events fire as conversations and campaigns happen.</div>
              ) : (
                <div className="ccx-deliveries" data-testid="webhooks-deliveries-list">
                  <div className="ccx-deliveries__list">
                    {deliveries.map((d) => (
                      <button
                        type="button"
                        key={d.id}
                        className={`ccx-deliveries__row${selectedDelivery === d.id ? ' is-active' : ''}`}
                        onClick={() => setSelectedDelivery(d.id)}
                        data-testid={`webhooks-delivery-${d.id}`}
                      >
                        <span className={`ccx-integrations__status${d.status === 'delivered' ? ' ccx-integrations__status--on' : ''}`}>{d.status}</span>
                        <span className="ccx-deliveries__event">{d.event}</span>
                        <span className="ccx-channels__cred-desc">{new Date(d.created_at).toLocaleString()}</span>
                      </button>
                    ))}
                  </div>
                  <div className="ccx-deliveries__detail" data-testid="webhooks-delivery-detail">
                    {(() => {
                      const d = deliveries.find((x) => x.id === selectedDelivery) ?? deliveries[0];
                      if (!d) return <div className="ccx-channels__state">Select a delivery to inspect it.</div>;
                      const pretty = (raw: string | null) => {
                        if (!raw) return '—';
                        try { return JSON.stringify(JSON.parse(raw), null, 2); } catch { return raw; }
                      };
                      return (
                        <>
                          <div className="ccx-adminconsole__row"><span className="ccx-adminconsole__row-label">Status</span><span className="ccx-adminconsole__row-value">{d.status}{d.response_code != null ? ` · HTTP ${d.response_code}` : ''} · attempt {d.attempt}</span></div>
                          <div className="ccx-adminconsole__row"><span className="ccx-adminconsole__row-label">Time</span><span className="ccx-adminconsole__row-value">{new Date(d.created_at).toLocaleString()}</span></div>
                          {d.error && <div className="ccx-adminconsole__row"><span className="ccx-adminconsole__row-label">Error</span><span className="ccx-adminconsole__row-value">{d.error}</span></div>}
                          <span className="ccx-services__label">Payload</span>
                          <pre className="ccx-deliveries__pre" data-testid="webhooks-delivery-payload">{pretty(d.payload)}</pre>
                          <span className="ccx-services__label">Response</span>
                          <pre className="ccx-deliveries__pre" data-testid="webhooks-delivery-response">{pretty(d.response_body)}</pre>
                          <div className="ccx-channels__cred-actions">
                            <Button label="Resend delivery" variant="primary" size="sm" isDisabled={resending} onClick={() => void resendDelivery(d.id)} data-testid="webhooks-delivery-resend" />
                          </div>
                        </>
                      );
                    })()}
                  </div>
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
