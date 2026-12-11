/**
 * Integrations (distinct from Channels).
 *
 * Channels = conversations in/out (WhatsApp, email, …). Integrations =
 * third-party business tools that push events INTO ConvoCX: e-commerce
 * stores (WooCommerce, Shopify), Nigerian/African payment providers
 * (Paystack, Flutterwave, Monnify) and custom webhooks.
 *
 * Config persists server-side via admin platform settings under
 * `integration.<id>.*`. Each provider gets a real webhook endpoint on the
 * backend (/api/webhooks/integrations/<id>) whose deliveries are logged and
 * shown here, so connections can be verified against live traffic.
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

interface IntegrationDef {
  id: string;
  name: string;
  group: string;
  description: string;
  webhook: boolean;
  fields: { key: string; label: string; type?: 'text' | 'password' }[];
  recommended?: boolean;
}

const INTEGRATIONS: IntegrationDef[] = [
  {
    id: 'woocommerce',
    name: 'WooCommerce',
    group: 'E-commerce',
    description: 'Orders, refunds and customer updates from your WooCommerce store — the most common store platform in Nigeria.',
    webhook: true,
    fields: [
      { key: 'storeUrl', label: 'Store URL', type: 'text' },
      { key: 'consumerKey', label: 'Consumer key', type: 'text' },
      { key: 'consumerSecret', label: 'Consumer secret', type: 'password' },
    ],
    recommended: true,
  },
  {
    id: 'shopify',
    name: 'Shopify',
    group: 'E-commerce',
    description: 'Order events and customer data from a Shopify store.',
    webhook: true,
    fields: [
      { key: 'storeDomain', label: 'Store domain', type: 'text' },
      { key: 'accessToken', label: 'Admin API access token', type: 'password' },
    ],
  },
  {
    id: 'paystack',
    name: 'Paystack',
    group: 'Payments',
    description: 'Payment success, failure and refund events from Paystack — point your Paystack webhook at the URL below.',
    webhook: true,
    fields: [{ key: 'secretKey', label: 'Secret key', type: 'password' }],
    recommended: true,
  },
  {
    id: 'flutterwave',
    name: 'Flutterwave',
    group: 'Payments',
    description: 'Transaction events from Flutterwave across cards, bank transfer and USSD.',
    webhook: true,
    fields: [{ key: 'secretHash', label: 'Secret hash', type: 'password' }],
    recommended: true,
  },
  {
    id: 'monnify',
    name: 'Monnify',
    group: 'Payments',
    description: 'Bank transfer and reserve-account events from Monnify.',
    webhook: true,
    fields: [
      { key: 'apiKey', label: 'API key', type: 'text' },
      { key: 'contractCode', label: 'Contract code', type: 'text' },
    ],
  },
  {
    id: 'custom',
    name: 'Custom webhook',
    group: 'Custom',
    description: 'Bring any tool: point its webhook at the URL below and the payloads land in the deliveries log.',
    webhook: true,
    fields: [{ key: 'secret', label: 'Shared secret (optional)', type: 'password' }],
    recommended: true,
  },
];

const GROUPS = ['E-commerce', 'Payments', 'Custom'];

export interface IntegrationsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function IntegrationsPage(_props: IntegrationsPageProps) {
  const toast = useToast();
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<IntegrationDef | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [events, setEvents] = useState<{ id: string; created_at: string; payload: string | null }[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const s = await api.adminSettings();
      setSettings(s ?? {});
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load integration config');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const configOf = (id: string): Record<string, unknown> | null =>
    (settings[`integration.${id}`] as Record<string, unknown> | undefined) ?? null;

  const webhookUrl = (id: string): string =>
    `${window.location.origin}/api/webhooks/integrations/${id}`;

  const open = async (def: IntegrationDef) => {
    setSelected(def);
    const cfg = configOf(def.id) ?? {};
    const next: Record<string, string> = {};
    for (const f of def.fields) next[f.key] = String(cfg[f.key] ?? '');
    setDraft(next);
    setEvents([]);
    try {
      const { events: rows } = await api.integrationEvents(def.id);
      setEvents(rows ?? []);
    } catch {
      setEvents([]);
    }
  };

  const save = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      await api.updateAdminSettings({ [`integration.${selected.id}`]: { ...configOf(selected.id), configured: true, ...draft } });
      toast({ body: `${selected.name} connected` });
      setSelected(null);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const disconnect = async () => {
    if (!selected) return;
    try {
      await api.updateAdminSettings({ [`integration.${selected.id}`]: { configured: false } });
      toast({ body: `${selected.name} disconnected` });
      setSelected(null);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Disconnect failed', type: 'error' });
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ body: 'Webhook URL copied' });
    } catch {
      toast({ body: 'Clipboard unavailable', type: 'error' });
    }
  };

  return (
    <div className="ccx-templates ccx-page">
      <div className="ccx-page__header" data-testid="ccx-templates-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Integrations</h1>
          <p className="ccx-page__desc">Business tools ConvoCX reacts to.</p>
        </div>
      </div>
    <p className="ccx-channels__cred-desc" style={{ maxWidth: 720 }}>
      Integrations differ from Channels: channels move conversations (WhatsApp, email, …), integrations connect your business tools so ConvoCX can react to orders, payments and custom events.
    </p>

    {loading ? (
      <div className="ccx-channels__state" data-testid="integrations-loading">Loading integrations…</div>
    ) : error ? (
      <div className="ccx-channels__state ccx-channels__state--error" data-testid="integrations-error">
        {error}
        <Button label="Retry" variant="ghost" onClick={() => void load()} />
      </div>
    ) : (
      GROUPS.map((group) => (
        <div className="ccx-templates__group" key={group} data-testid={`integrations-group-${group}`}>
          <div className="ccx-templates__group-head">
            <span className="ccx-templates__group-name">{group}</span>
          </div>
          <div className="ccx-channels__grid" data-testid="integrations-grid">
            {INTEGRATIONS.filter((d) => d.group === group).map((def) => {
              const cfg = configOf(def.id);
              return (
                <button
                  key={def.id}
                  type="button"
                  className="ccx-channels__card"
                  onClick={() => void open(def)}
                  data-testid={`integrations-card-${def.id}`}
                >
                  <span className="ccx-channels__avatar-wrap">
                    <span className="ccx-channels__avatar" style={{ background: 'var(--color-primary-500)' }}>
                      {def.name.charAt(0)}
                    </span>
                  </span>
                  <span className="ccx-channels__name">{def.name}</span>
                  <span className="ccx-templates__body-preview">{def.description}</span>
                  <span className="ccx-integrations__status-row">
                    <span className={`ccx-integrations__status${cfg?.configured ? ' ccx-integrations__status--on' : ''}`} data-testid={`integrations-status-${def.id}`}>
                      {cfg?.configured ? 'Connected' : 'Not connected'}
                    </span>
                    {def.recommended && <span className="ccx-integrations__rec">Recommended</span>}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))
    )}

    <Dialog isOpen={selected != null} onOpenChange={(o) => !o && setSelected(null)} width={520}>
      <Layout
        header={<DialogHeader title={selected?.name ?? ''} onOpenChange={() => setSelected(null)} />}
        content={
          <LayoutContent>
            <div className="ccx-templates__editor">
              {selected?.description && <p className="ccx-channels__cred-desc">{selected.description}</p>}
              {selected?.webhook && (
                <div className="ccx-integrations__webhook" data-testid="integrations-webhook">
                  <span className="ccx-templates__field-label">Webhook endpoint — point the provider here</span>
                  <div className="ccx-integrations__webhook-row">
                    <code>{selected ? webhookUrl(selected.id) : ''}</code>
                    <Button label="Copy URL" variant="ghost" size="sm" onClick={() => void copy(selected ? webhookUrl(selected.id) : '')} />
                  </div>
                </div>
              )}
              {(selected?.fields ?? []).map((f) => (
                <TextInput
                  key={f.key}
                  label={f.label}
                  type={f.type === 'password' ? 'password' : 'text'}
                  value={draft[f.key] ?? ''}
                  onChange={(v) => setDraft((prev) => ({ ...prev, [f.key]: v }))}
                  data-testid={`integrations-field-${f.key}`}
                />
              ))}
              {events.length > 0 && (
                <div className="ccx-integrations__events" data-testid="integrations-events">
                  <span className="ccx-templates__field-label">Recent deliveries</span>
                  {events.slice(0, 5).map((e) => (
                    <div className="ccx-integrations__event" key={e.id}>
                      <code>{(e.payload ?? '').slice(0, 60) || '(empty payload)'}</code>
                      <span>{new Date(e.created_at).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              )}
                <div className="ccx-channels__cred-actions">
                  {configOf(selected?.id ?? '')?.configured ? (
                    <Button label="Disconnect" variant="ghost" onClick={() => void disconnect()} data-testid="integrations-disconnect" />
                  ) : null}
                  <Button label="Cancel" variant="ghost" onClick={() => setSelected(null)} />
                  <Button label={configOf(selected?.id ?? '')?.configured ? 'Save' : 'Connect'} variant="primary" isDisabled={saving} onClick={() => void save()} data-testid="integrations-save" />
                </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>
  </div>
  );
}
