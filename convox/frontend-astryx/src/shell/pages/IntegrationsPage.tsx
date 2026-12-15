/**
 * Integrations — per-workspace connections to business tools.
 *
 * Channels = conversations in/out (WhatsApp, email, …). Integrations =
 * the workspace's OWN business apps (Shopify, WooCommerce, Paystack, …):
 * each workspace connects its own store/account (workspace admins only,
 * gated by the plan's `integrations` feature — Growth and above). Tokens
 * are stored server-side per workspace, encrypted, and order/payment
 * events land on the matching ConvoCX contact (matched by email/phone).
 *
 * One-click where the provider offers merchant OAuth: the PLATFORM Shopify
 * app is registered ONCE by a super admin (section below, stored in
 * platform_settings); each workspace then connects its store with one
 * click and gets its own token. Providers without merchant OAuth
 * (Paystack/Flutterwave keys, self-hosted WooCommerce key pairs) use the
 * guided credential form — still per-workspace, and WooCommerce/Shopify
 * webhooks are registered automatically where their APIs allow it.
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
import { useAuth } from '../../inbox/auth';
import { isSuperAdminRole } from '../navigation';
import './pages.css';

interface IntegrationDef {
  id: string;
  name: string;
  group: string;
  description: string;
  fields: { key: string; label: string; type?: 'text' | 'password' }[];
  recommended?: boolean;
  oneClickNote?: string;
}

const INTEGRATIONS: IntegrationDef[] = [
  {
    id: 'woocommerce',
    name: 'WooCommerce',
    group: 'E-commerce',
    description: 'Orders, refunds and customer updates from your WooCommerce store — events land on the matching ConvoCX contact. One-click connect approves ConvoCX inside your own WP admin and registers webhooks automatically — you never type or share an API key.',
    fields: [
      { key: 'storeUrl', label: 'Store URL', type: 'text' },
      { key: 'consumerKey', label: 'Consumer key', type: 'text' },
      { key: 'consumerSecret', label: 'Consumer secret', type: 'password' },
    ],
    recommended: true,
    oneClickNote: 'One-click: enter your store URL and approve ConvoCX on the WooCommerce authorization screen in your WP admin. WooCommerce generates a scoped key pair for ConvoCX and sends it straight to us — no copy/pasting keys. The manual key fields below are only a fallback.',
  },
  {
    id: 'shopify',
    name: 'Shopify',
    group: 'E-commerce',
    description: 'Order events and customer data from your Shopify store, matched to contacts by email/phone.',
    fields: [
      { key: 'storeDomain', label: 'Store domain (xxx.myshopify.com)', type: 'text' },
      { key: 'accessToken', label: 'Admin API access token (manual fallback)', type: 'password' },
    ],
    oneClickNote: 'With one-click connect, Shopify asks your store owner to approve ConvoCX — no tokens to copy. We register order webhooks automatically.',
  },
  {
    id: 'paystack',
    name: 'Paystack',
    group: 'Payments',
    description: 'Payment success, failure and refund events from your Paystack account. No keys needed: click Connect, then in the NEW Paystack dashboard go to Developers → API configuration and paste the webhook URL below — separately for Test mode and Live mode (they have separate URL fields). For signature verification, generate a Webhook signing secret (whsec_…) under Developers → API configuration → Webhook signing secrets and paste it here; the legacy secret key also still works.',
    fields: [
      { key: 'signingSecret', label: 'Webhook signing secret (whsec_… — recommended, optional)', type: 'password' },
      { key: 'secretKey', label: 'Secret key (legacy verification, optional)', type: 'password' },
    ],
    recommended: true,
  },
  {
    id: 'flutterwave',
    name: 'Flutterwave',
    group: 'Payments',
    description: 'Transaction events from Flutterwave across cards, bank transfer and USSD. No keys needed: click Connect, then paste the webhook URL below into Flutterwave (Settings → Webhooks). The secret hash is optional.',
    fields: [{ key: 'secretHash', label: 'Secret hash (optional — signature verification only)', type: 'password' }],
    recommended: true,
  },
  {
    id: 'monnify',
    name: 'Monnify',
    group: 'Payments',
    description: 'Bank transfer and reserve-account events from Monnify.',
    fields: [
      { key: 'apiKey', label: 'API key (optional — only needed to query Monnify later)', type: 'text' },
      { key: 'contractCode', label: 'Contract code (optional)', type: 'text' },
    ],
  },
  {
    id: 'slack',
    name: 'Slack',
    group: 'Communication',
    description: 'Post new-conversation notifications and alerts into your Slack channel. One-click connect — your team approves ConvoCX in Slack, no tokens to copy.',
    fields: [],
    recommended: true,
  },
  {
    id: 'wordpress',
    name: 'WordPress',
    group: 'Communication',
    description: 'Connect your WordPress site via WordPress.com (Jetpack sites): ConvoCX verifies the site you own and links it to this workspace. Add the chat widget with our embed snippet on any site.',
    fields: [],
  },
  {
    id: 'realtimekit',
    name: 'Cloudflare RealtimeKit',
    group: 'Communication',
    description: 'Audio/video calls with screen sharing from the inbox (agent starts calls in website-chat threads). Enabled by platform configuration — connect here to switch it on for this workspace.',
    fields: [],
  },
  {
    id: 'stripe',
    name: 'Stripe',
    group: 'Payments',
    description: 'Payment, subscription and invoice events from Stripe. No keys needed: click Connect, then add the webhook URL below in Stripe (Developers → Webhooks → Add destination). The whsec_ signing secret is optional, for signature verification.',
    fields: [{ key: 'signingSecret', label: 'Webhook signing secret (whsec_…, optional)', type: 'password' }],
    recommended: true,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    group: 'AI & Translation',
    description: 'Use your own OpenAI key for AI reply assistance in this workspace. Stored encrypted, write-only; test the connection any time.',
    fields: [{ key: 'apiKey', label: 'OpenAI API key', type: 'password' }],
  },
  {
    id: 'google-translate',
    name: 'Google Translate',
    group: 'AI & Translation',
    description: 'Translate messages between your language and your customers’ — agents and customers each write in their own language. Enabled by the platform translation key; pick your default target language.',
    fields: [{ key: 'targetLanguage', label: 'Default target language (e.g. en, yo, ig, ha)', type: 'text' }],
  },
  {
    id: 'dialogflow',
    name: 'Dialogflow',
    group: 'AI & Translation',
    description: 'Google Dialogflow: route widget questions to your Dialogflow agent (detectIntent) so common queries are answered automatically before an agent picks up.',
    fields: [
      { key: 'projectId', label: 'Dialogflow project ID', type: 'text' },
      { key: 'serviceAccountJson', label: 'Service account JSON (one-line paste)', type: 'password' },
      { key: 'language', label: 'Language code (default en)', type: 'text' },
    ],
  },
  {
    id: 'zoho-crm',
    name: 'Zoho CRM',
    group: 'CRM',
    description: 'Sync customer context with Zoho CRM (read access). One-click connect via Zoho OAuth — sign in to Zoho and approve; tokens refresh automatically.',
    fields: [{ key: 'dataCenter', label: 'Zoho data centre (com = US, eu, in, au, jp, ca)', type: 'text' }],
  },
  {
    id: 'custom',
    name: 'Custom webhook',
    group: 'Custom',
    description: 'Bring any tool: point its webhook at the URL below and the payloads land in this workspace’s deliveries log, matched to contacts when they carry an email/phone.',
    fields: [{ key: 'secret', label: 'Shared secret (optional)', type: 'password' }],
    recommended: true,
  },
];

const GROUPS = ['E-commerce', 'Payments', 'Communication', 'AI & Translation', 'CRM', 'Custom'];

interface Connection {
  id: string;
  provider: string;
  status: string;
  config: Record<string, unknown>;
  webhookUrl: string;
  createdAt: string;
}

export interface IntegrationsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function IntegrationsPage(_props: IntegrationsPageProps) {
  const toast = useToast();
  const { user } = useAuth();
  const isSuper = isSuperAdminRole(user?.role);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [planHas, setPlanHas] = useState(true);
  const [shopifyOneClick, setShopifyOneClick] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<IntegrationDef | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [events, setEvents] = useState<Array<{ id: string; created_at: string; payload: string | null; event_type?: string | null; contact_id?: string | null }>>([]);
  const [saving, setSaving] = useState(false);
  const [platformApps, setPlatformApps] = useState<Record<string, { oauthClientId: string; oauthClientSecret: string; apiKey: string }>>({});
  const platformApp = (id: string) => platformApps[id] ?? { oauthClientId: '', oauthClientSecret: '', apiKey: '' };
  const setPlatformApp = (id: string, patch: Partial<{ oauthClientId: string; oauthClientSecret: string; apiKey: string }>) =>
    setPlatformApps((prev) => ({ ...prev, [id]: { ...(prev[id] ?? { oauthClientId: '', oauthClientSecret: '', apiKey: '' }), ...patch } }));
  const [savingPlatform, setSavingPlatform] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.listIntegrations();
      setConnections(data.connections ?? []);
      setPlanHas(data.planHasIntegrations !== false);
      setShopifyOneClick(data.platformOauth?.shopify === true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load integrations');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // Shopify/WooCommerce one-click callbacks land back here flagged.
    if (/shopify=connected/.test(window.location.hash)) {
      toast({ body: 'Shopify connected to this workspace' });
      window.history.replaceState(null, '', '#/integrations');
    } else if (/woocommerce=connected/.test(window.location.hash)) {
      toast({ body: 'WooCommerce connected to this workspace' });
      window.history.replaceState(null, '', '#/integrations');
    } else if (/slack=connected/.test(window.location.hash)) {
      toast({ body: 'Slack connected to this workspace' });
      window.history.replaceState(null, '', '#/integrations');
    } else if (/wordpress=connected/.test(window.location.hash)) {
      toast({ body: 'WordPress site connected to this workspace' });
      window.history.replaceState(null, '', '#/integrations');
    } else if (/zoho=connected/.test(window.location.hash)) {
      toast({ body: 'Zoho CRM connected to this workspace' });
      window.history.replaceState(null, '', '#/integrations');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Super admins also see the platform OAuth app fields (registered once).
  useEffect(() => {
    if (!isSuper) return;
    void (async () => {
      try {
        const s = await api.adminSettings();
        const next: Record<string, { oauthClientId: string; oauthClientSecret: string; apiKey: string }> = {};
        for (const id of ['shopify', 'slack', 'wordpress', 'zoho-crm', 'google-translate', 'openai']) {
          const cfg = (s[`integration.${id}`] as { oauthClientId?: string; oauthClientSecret?: string; apiKey?: string } | undefined) ?? {};
          next[id] = {
            oauthClientId: String(cfg.oauthClientId ?? ''),
            oauthClientSecret: String(cfg.oauthClientSecret ?? ''),
            apiKey: String(cfg.apiKey ?? ''),
          };
        }
        setPlatformApps(next);
      } catch { /* platform section stays blank */ }
    })();
  }, [isSuper]);

  const connectionOf = (id: string): Connection | undefined => connections.find((c) => c.provider === id);

  const open = async (def: IntegrationDef) => {
    setSelected(def);
    const conn = connectionOf(def.id);
    const next: Record<string, string> = {};
    for (const f of def.fields) {
      next[f.key] = f.type === 'password' ? '' : String(conn?.config?.[f.key] ?? '');
    }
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
      const res = await api.connectIntegration(selected.id, draft);
      toast({
        body: res.webhookRegistration
          ? `${selected.name} connected — ${res.webhookRegistration.message ?? (res.webhookRegistration.ok ? 'webhooks registered' : 'webhook registration failed, use the URL below')}`
          : `${selected.name} connected to this workspace`,
      });
      setSelected(null);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const connectShopifyOneClick = async () => {
    const shop = (draft.storeDomain ?? '').trim().toLowerCase();
    if (!shop) {
      toast({ body: 'Enter your store domain first (xxx.myshopify.com)', type: 'error' });
      return;
    }
    setSaving(true);
    try {
      const { url } = await api.shopifyAuthorize(shop);
      window.location.href = url;
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not start Shopify connect', type: 'error' });
      setSaving(false);
    }
  };

  const connectWooOneClick = async () => {
    const storeUrl = (draft.storeUrl ?? '').trim();
    if (!storeUrl) {
      toast({ body: 'Enter your store URL first (https://your-shop.com)', type: 'error' });
      return;
    }
    setSaving(true);
    try {
      const { url } = await api.wooAuthorize(storeUrl);
      window.location.href = url;
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not start WooCommerce connect', type: 'error' });
      setSaving(false);
    }
  };

  const disconnect = async () => {
    if (!selected) return;
    try {
      await api.disconnectIntegration(selected.id);
      toast({ body: `${selected.name} disconnected from this workspace` });
      setSelected(null);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Disconnect failed', type: 'error' });
    }
  };

  const oneClickConnect = async (provider: string, extra?: Record<string, unknown>) => {
    setSaving(true);
    try {
      const { url } = await api.oneClickAuthorize(provider, extra);
      window.location.href = url;
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not start connect', type: 'error' });
      setSaving(false);
    }
  };

  const testConnection = async (kind: 'slack' | 'openai') => {
    setSaving(true);
    try {
      if (kind === 'slack') {
        const res = await api.testSlackIntegration();
        toast({ body: `Test message sent to ${res.channel || 'your Slack channel'}` });
      } else {
        const res = await api.testOpenAiIntegration();
        toast({ body: `OpenAI connection works (${res.models ?? 0} models visible)` });
      }
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Test failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const savePlatformApp = async (provider: string, label: string) => {
    setSavingPlatform(true);
    try {
      const v = platformApp(provider);
      await api.updateAdminSettings({
        [`integration.${provider}`]: {
          oauthClientId: v.oauthClientId.trim(),
          oauthClientSecret: v.oauthClientSecret.trim(),
          apiKey: v.apiKey.trim(),
          active: Boolean(v.oauthClientId.trim() || v.apiKey.trim()),
        },
      });
      toast({ body: `Platform ${label} app saved — workspaces can now one-click connect` });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSavingPlatform(false);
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

  const webhookDisplay = (def: IntegrationDef): string => {
    const conn = connectionOf(def.id);
    return conn?.webhookUrl ?? `${window.location.origin}/api/webhooks/integrations/${def.id}/<your-workspace-token after connecting>`;
  };

  return (
    <div className="ccx-templates ccx-page">
      <div className="ccx-page__header" data-testid="ccx-templates-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Integrations</h1>
          <p className="ccx-page__desc">Your business apps, connected per workspace.</p>
        </div>
      </div>
    <p className="ccx-channels__cred-desc" style={{ maxWidth: 720 }}>
      Integrations differ from Channels: channels move conversations (WhatsApp, email, …), integrations connect
      this workspace’s own tools — Shopify, WooCommerce, Paystack … — so orders and payments land in this inbox
      matched to the same contact records. Each workspace connects its own accounts; tokens never leave the workspace.
    </p>

    {!planHas && (
      <div className="ccx-channels__state" data-testid="integrations-plan-gate">
        Integrations are included on Growth plans and above. Upgrade to connect Shopify, WooCommerce, Paystack and other apps to this workspace.
      </div>
    )}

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
              const conn = connectionOf(def.id);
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
                    <span className={`ccx-integrations__status${conn ? ' ccx-integrations__status--on' : ''}`} data-testid={`integrations-status-${def.id}`}>
                      {conn ? 'Connected' : 'Not connected'}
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

    {isSuper && (
      <section className="ccx-notifications__prefs" data-testid="integrations-platform-apps">
        <h2 className="ccx-templates__wa-title">Platform OAuth apps (super admin)</h2>
        <p className="ccx-channels__cred-desc">
          Register each provider app ONCE here (provider developer portal). Workspace admins then get a
          one-click “Connect” for their own accounts — they never see these keys, and each workspace
          keeps its own token. Redirect URLs to register per provider are shown under each app.
        </p>
        {([
          { id: 'shopify', label: 'Shopify', kind: 'oauth' as const, redirect: '/api/integrations/shopify/callback' },
          { id: 'slack', label: 'Slack', kind: 'oauth' as const, redirect: '/api/integrations/slack/callback' },
          { id: 'wordpress', label: 'WordPress.com', kind: 'oauth' as const, redirect: '/api/integrations/wordpress/callback' },
          { id: 'zoho-crm', label: 'Zoho CRM', kind: 'oauth' as const, redirect: '/api/integrations/zoho-crm/callback' },
          { id: 'google-translate', label: 'Google Translate', kind: 'apiKey' as const, redirect: '' },
          { id: 'openai', label: 'OpenAI (platform fallback key)', kind: 'apiKey' as const, redirect: '' },
        ]).map((app) => (
          <div key={app.id} data-testid={`integrations-platform-${app.id}`}>
            <h3 className="ccx-templates__wa-title">{app.label}</h3>
            {app.kind === 'oauth' ? (
              <>
                <TextInput label={`${app.label} Client ID (platform app)`} autoComplete="off" value={platformApp(app.id).oauthClientId} onChange={(v) => setPlatformApp(app.id, { oauthClientId: v })} data-testid={`integrations-platform-${app.id}-clientid`} />
                <TextInput label={`${app.label} Client secret (platform app)`} type="password" autoComplete="new-password" value={platformApp(app.id).oauthClientSecret} onChange={(v) => setPlatformApp(app.id, { oauthClientSecret: v })} data-testid={`integrations-platform-${app.id}-secret`} />
                <p className="ccx-channels__cred-desc">Redirect URI: <code>{window.location.origin}{app.redirect}</code></p>
              </>
            ) : (
              <TextInput label={`${app.label} API key (platform)`} type="password" autoComplete="new-password" value={platformApp(app.id).apiKey} onChange={(v) => setPlatformApp(app.id, { apiKey: v })} data-testid={`integrations-platform-${app.id}-apikey`} />
            )}
            <div className="ccx-channels__cred-actions">
              <Button label={`Save platform ${app.label} app`} variant="primary" size="sm" isDisabled={savingPlatform} onClick={() => void savePlatformApp(app.id, app.label)} data-testid={`integrations-platform-${app.id}-save`} />
            </div>
          </div>
        ))}
      </section>
    )}

    <Dialog isOpen={selected != null} onOpenChange={(o) => !o && setSelected(null)} width={520}>
      <Layout
        header={<DialogHeader title={selected?.name ?? ''} onOpenChange={() => setSelected(null)} />}
        content={
          <LayoutContent>
            <div className="ccx-templates__editor">
              {selected?.description && <p className="ccx-channels__cred-desc">{selected.description}</p>}
              {selected?.oneClickNote && <p className="ccx-channels__cred-desc">{selected.oneClickNote}</p>}
              {selected && (
                <div className="ccx-integrations__webhook" data-testid="integrations-webhook">
                  <span className="ccx-templates__field-label">This workspace’s webhook endpoint — point the provider here</span>
                  <div className="ccx-integrations__webhook-row">
                    <code>{webhookDisplay(selected)}</code>
                    <Button label="Copy URL" variant="ghost" size="sm" onClick={() => void copy(webhookDisplay(selected))} />
                  </div>
                </div>
              )}
              {selected?.id === 'woocommerce' && (
                <div className="ccx-channels__cred-actions" data-testid="integrations-woo-oneclick">
                  <Button label="Connect with WooCommerce (one-click)" variant="primary" size="sm" isDisabled={saving || !planHas} onClick={() => void connectWooOneClick()} data-testid="integrations-woo-connect" />
                </div>
              )}
              {selected?.id === 'slack' && (
                <div className="ccx-channels__cred-actions" data-testid="integrations-slack-oneclick">
                  <Button label="Connect with Slack (one-click)" variant="primary" size="sm" isDisabled={saving || !planHas} onClick={() => void oneClickConnect('slack')} data-testid="integrations-slack-connect" />
                  {connectionOf('slack') && (
                    <Button label="Send test message" variant="ghost" size="sm" isDisabled={saving} onClick={() => void testConnection('slack')} data-testid="integrations-slack-test" />
                  )}
                </div>
              )}
              {selected?.id === 'wordpress' && (
                <div className="ccx-channels__cred-actions" data-testid="integrations-wordpress-oneclick">
                  <Button label="Connect WordPress site (one-click)" variant="primary" size="sm" isDisabled={saving || !planHas} onClick={() => void oneClickConnect('wordpress')} data-testid="integrations-wordpress-connect" />
                </div>
              )}
              {selected?.id === 'zoho-crm' && (
                <div className="ccx-channels__cred-actions" data-testid="integrations-zoho-oneclick">
                  <Button label="Connect with Zoho (one-click)" variant="primary" size="sm" isDisabled={saving || !planHas} onClick={() => void oneClickConnect('zoho-crm', { dataCenter: (draft.dataCenter || 'com').trim().toLowerCase() })} data-testid="integrations-zoho-connect" />
                </div>
              )}
              {selected?.id === 'openai' && connectionOf('openai') && (
                <div className="ccx-channels__cred-actions">
                  <Button label="Test connection" variant="ghost" size="sm" isDisabled={saving} onClick={() => void testConnection('openai')} data-testid="integrations-openai-test" />
                </div>
              )}
              {selected?.id === 'shopify' && shopifyOneClick && (
                <div className="ccx-channels__cred-actions" data-testid="integrations-shopify-oneclick">
                  <Button label="Connect with Shopify (one-click)" variant="primary" size="sm" isDisabled={saving || !planHas} onClick={() => void connectShopifyOneClick()} data-testid="integrations-shopify-connect" />
                </div>
              )}
              <p className="ccx-channels__cred-desc" data-testid="integrations-security-note">
                Security: anything you paste here is encrypted at rest, write-only (never shown again or sent to the browser), scoped to this workspace only, and deleted when you disconnect. Where a provider offers it, prefer a restricted / read-only key.
              </p>
              {(selected?.fields ?? []).filter((f) => !(selected?.id === 'shopify' && shopifyOneClick && f.key === 'accessToken')).map((f) => (
                <TextInput
                  key={f.key}
                  label={f.label}
                  type={f.type === 'password' ? 'password' : 'text'}
                  autoComplete={f.type === 'password' ? 'new-password' : 'off'}
                  value={draft[f.key] ?? ''}
                  onChange={(v) => setDraft((prev) => ({ ...prev, [f.key]: v }))}
                  data-testid={`integrations-field-${f.key}`}
                />
              ))}
              {events.length > 0 && (
                <div className="ccx-integrations__events" data-testid="integrations-events">
                  <span className="ccx-templates__field-label">Recent deliveries (this workspace)</span>
                  {events.slice(0, 5).map((e) => (
                    <div className="ccx-integrations__event" key={e.id}>
                      <code>{(e.payload ?? '').slice(0, 60) || '(empty payload)'}</code>
                      <span>{e.event_type ?? ''}{e.contact_id ? ' · contact linked' : ''} · {new Date(e.created_at).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              )}
                <div className="ccx-channels__cred-actions">
                  {connectionOf(selected?.id ?? '') ? (
                    <Button label="Disconnect" variant="ghost" onClick={() => void disconnect()} data-testid="integrations-disconnect" />
                  ) : null}
                  <Button label="Cancel" variant="ghost" onClick={() => setSelected(null)} />
                  <Button label={connectionOf(selected?.id ?? '') ? 'Save' : 'Connect'} variant="primary" isDisabled={saving || !planHas} onClick={() => void save()} data-testid="integrations-save" />
                </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>
  </div>
  );
}
