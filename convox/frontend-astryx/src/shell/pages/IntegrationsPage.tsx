/**
 * Apps — workspace integrations with business tools.
 *
 * Workspace users should never have to enter API keys/secrets where the
 * provider supports OAuth. Super admins register each OAuth app ONCE in
 * Services → Platform OAuth apps (platform_settings, env fallback); here
 * workspace admins just click "Connect with <Provider>" and approve in the
 * provider's own screen. Providers with no OAuth/delegated connect
 * (Dialogflow service account, OpenAI when no platform key exists) or the
 * webhook-only payment providers keep a minimal connect flow — optional
 * signature secrets are tucked into an "Advanced (optional)" disclosure.
 * One-click availability comes from the API (`platformOauth` flags);
 * when the admin hasn't configured a provider yet we show a clear notice
 * instead of asking the user for keys.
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
import { AppLogo } from '../../brand/AppLogo';
import { appSetupGuideUrl } from '../guideLinks';
import './pages.css';

interface FieldDef {
  key: string;
  label: string;
  type?: 'text' | 'password';
  advanced?: boolean;
}

interface IntegrationDef {
  id: string;
  name: string;
  group: string;
  description: string;
  fields: FieldDef[];
  recommended?: boolean;
  /** Provider needs a super-admin platform app/key (Services → Platform OAuth apps). */
  adminKey?: string;
  webhook?: boolean;
}

const INTEGRATIONS: IntegrationDef[] = [
  {
    id: 'woocommerce',
    name: 'WooCommerce',
    group: 'E-commerce',
    description: 'Orders, refunds and customer updates from your WooCommerce store — matched to ConvoCX contacts. One-click: enter your store URL and approve ConvoCX inside your WP admin; WooCommerce sends a scoped key pair to us and we register webhooks — no keys to copy.',
    fields: [
      { key: 'storeUrl', label: 'Store URL (https://your-shop.com)', type: 'text' },
      { key: 'consumerKey', label: 'Manual fallback: Consumer key', type: 'text', advanced: true },
      { key: 'consumerSecret', label: 'Manual fallback: Consumer secret', type: 'password', advanced: true },
    ],
    recommended: true,
    webhook: true,
  },
  {
    id: 'shopify',
    name: 'Shopify',
    group: 'E-commerce',
    description: 'Order events and customer data from your Shopify store. One-click connect: approve ConvoCX in Shopify and order webhooks are registered automatically.',
    fields: [{ key: 'storeDomain', label: 'Store domain (your-shop.myshopify.com)', type: 'text' }],
    adminKey: 'shopify',
    webhook: true,
  },
  {
    id: 'paystack',
    name: 'Paystack',
    group: 'Payments',
    description: 'Payment success, failure and refund events from your Paystack account. Click Connect (no keys needed), then paste the webhook URL below into the Paystack dashboard → Developers → API configuration — separately for Test and Live mode. Signature verification is optional in Advanced.',
    fields: [
      { key: 'signingSecret', label: 'Webhook signing secret (whsec_…, optional)', type: 'password', advanced: true },
      { key: 'secretKey', label: 'Secret key (legacy verification, optional)', type: 'password', advanced: true },
    ],
    recommended: true,
    webhook: true,
  },
  {
    id: 'flutterwave',
    name: 'Flutterwave',
    group: 'Payments',
    description: 'Transaction events from Flutterwave across cards, bank transfer and USSD. Click Connect (no keys needed), then paste the webhook URL into Flutterwave → Settings → Webhooks.',
    fields: [{ key: 'secretHash', label: 'Secret hash (optional verification)', type: 'password', advanced: true }],
    recommended: true,
    webhook: true,
  },
  {
    id: 'monnify',
    name: 'Monnify',
    group: 'Payments',
    description: 'Bank transfer and reserve-account events from Monnify. Click Connect, then paste the webhook URL into Monnify.',
    fields: [
      { key: 'apiKey', label: 'API key (optional)', type: 'text', advanced: true },
      { key: 'contractCode', label: 'Contract code (optional)', type: 'text', advanced: true },
    ],
    webhook: true,
  },
  {
    id: 'bachs',
    name: 'Bachs',
    group: 'Payments',
    description: 'Checkout, collection, refund and payout events from Bachs. Click Connect (no keys needed), then paste the workspace webhook URL into Bachs Developer Portal → Webhooks. Signature verification with the endpoint signing secret is optional in Advanced.',
    fields: [{ key: 'signingSecret', label: 'Webhook signing secret (optional — verifies X-Bachs-Signature)', type: 'password', advanced: true }],
    recommended: true,
    webhook: true,
  },
  {
    id: 'paddle',
    name: 'Paddle',
    group: 'Payments',
    description: 'Billing transactions, subscriptions, invoices and adjustments from Paddle. Click Connect, then add the workspace webhook URL as a Paddle notification destination. Add its secret key in Advanced to verify Paddle-Signature.',
    fields: [{ key: 'signingSecret', label: 'Notification destination secret key (optional — verifies Paddle-Signature)', type: 'password', advanced: true }],
    recommended: true,
    webhook: true,
  },
  {
    id: 'stripe',
    name: 'Stripe',
    group: 'Payments',
    description: 'Payment, subscription and invoice events. One-click connects your Stripe account (read-only) and automatically registers the webhook — zero setup. If your admin hasn’t enabled Stripe one-click yet, you can still connect webhook-only with the URL below.',
    fields: [{ key: 'signingSecret', label: 'Webhook signing secret (whsec_…, optional for webhook-only)', type: 'password', advanced: true }],
    recommended: true,
    adminKey: 'stripe',
    webhook: true,
  },
  {
    id: 'slack',
    name: 'Slack',
    group: 'Communication',
    description: 'Post new-conversation notifications into your Slack channel. One-click — your team approves ConvoCX in Slack; nothing to copy.',
    fields: [],
    recommended: true,
    adminKey: 'slack',
  },
  {
    id: 'wordpress',
    name: 'WordPress',
    group: 'Communication',
    description: 'Connect your WordPress site via WordPress.com (Jetpack sites): approve access once and your site is linked. Add the chat widget with our embed snippet on any site.',
    fields: [],
    adminKey: 'wordpress',
  },
  {
    id: 'realtimekit',
    name: 'Cloudflare RealtimeKit',
    group: 'Communication',
    description: 'Audio/video calls with screen sharing from the inbox (agent starts calls in website-chat threads). Enabled for this workspace once your admin has configured RealtimeKit in Services.',
    fields: [],
    adminKey: 'realtimekit',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    group: 'AI & Translation',
    description: 'AI reply assistance in this workspace. When your admin has configured the platform OpenAI key you just enable it — no key needed. Otherwise your own key is required (OpenAI has no OAuth for this).',
    fields: [{ key: 'apiKey', label: 'OpenAI API key', type: 'password' }],
    adminKey: 'openai',
  },
  {
    id: 'google-translate',
    name: 'Google Translate',
    group: 'AI & Translation',
    description: 'Translate messages between your language and your customers’ — set the default target language and enable. Uses the platform translation key configured by your admin.',
    fields: [{ key: 'targetLanguage', label: 'Default target language (e.g. en, yo, ig, ha)', type: 'text' }],
    adminKey: 'googleTranslate',
  },
  {
    id: 'dialogflow',
    name: 'Dialogflow',
    group: 'AI & Translation',
    description: 'Google Dialogflow: route widget questions to your Dialogflow agent. Dialogflow has no one-click OAuth for this — connect with your own agent’s service account (per workspace).',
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
    description: 'Sync customer context with Zoho CRM (read access). One-click — sign in to Zoho and approve; tokens refresh automatically.',
    fields: [{ key: 'dataCenter', label: 'Zoho region (com = US, eu, in, au…; defaults to US)', type: 'text', advanced: true }],
    adminKey: 'zoho',
  },
  {
    id: 'facebook-leads',
    name: 'Facebook Lead Ads',
    group: 'Lead Generation',
    description: 'Capture leads from Facebook and Instagram Instant Forms directly into this workspace’s CRM. Each lead becomes a contact (lifecycle: Lead), gets an automatic follow-up task and appears in Business context. Add the webhook URL in Meta for Developers → Webhooks → Page → leadgen.',
    fields: [
      { key: 'pageAccessToken', label: 'Page access token (optional — fetch full lead field data from Graph API)', type: 'password', advanced: true },
      { key: 'verifyToken', label: 'Webhook verify token (optional — defaults to Meta webhook verify token)', type: 'password', advanced: true },
    ],
    recommended: true,
    webhook: true,
  },
  {
    id: 'instagram-leads',
    name: 'Instagram Lead Ads',
    group: 'Lead Generation',
    description: 'Capture Instagram lead form submissions. Uses the same Meta leadgen webhook; connect to get a dedicated webhook URL for your Instagram forms.',
    fields: [
      { key: 'pageAccessToken', label: 'Page access token (optional)', type: 'password', advanced: true },
      { key: 'verifyToken', label: 'Webhook verify token (optional)', type: 'password', advanced: true },
    ],
    webhook: true,
  },
  {
    id: 'linkedin-leads',
    name: 'LinkedIn Lead Gen Forms',
    group: 'Lead Generation',
    description: 'Receive LinkedIn Lead Gen Form submissions into CRM contacts with lead source, campaign and follow-up task. Point LinkedIn’s lead response webhook (or Zapier/Make relay) at the URL below.',
    fields: [{ key: 'webhookSecret', label: 'Webhook secret (optional)', type: 'password', advanced: true }],
    webhook: true,
  },
  {
    id: 'google-ads',
    name: 'Google Ads Lead Forms',
    group: 'Lead Generation',
    description: 'Capture Google Ads lead form extensions (user_column_data payloads) into CRM contacts with automatic follow-up scheduling. Paste the webhook URL in your lead delivery endpoint.',
    fields: [{ key: 'webhookKey', label: 'Webhook key (optional)', type: 'password', advanced: true }],
    recommended: true,
    webhook: true,
  },
  {
    id: 'tiktok-leads',
    name: 'TikTok Lead Generation',
    group: 'Lead Generation',
    description: 'Bring TikTok Lead Generation form answers into the CRM as leads — phone, email, name and company mapped automatically, with a follow-up task.',
    fields: [{ key: 'secret', label: 'TikTok webhook secret (optional)', type: 'password', advanced: true }],
    webhook: true,
  },
  {
    id: 'webhook-leads',
    name: 'Website / API lead capture',
    group: 'Lead Generation',
    description: 'Connect any website form, landing page or automation by POSTing JSON (name, email, phone, company, message) to the webhook URL below. Great for Webflow, WordPress, Typeform, Zapier or custom sites.',
    fields: [{ key: 'secret', label: 'Shared secret (optional)', type: 'password', advanced: true }],
    recommended: true,
    webhook: true,
  },
  {
    id: 'custom',
    name: 'Custom webhook',
    group: 'Custom',
    description: 'Bring any tool: point its webhook at the URL below and payloads land in this workspace’s deliveries log, matched to contacts when they carry an email/phone.',
    fields: [{ key: 'secret', label: 'Shared secret (optional)', type: 'password', advanced: true }],
    recommended: true,
    webhook: true,
  },
];

const GROUPS = ['E-commerce', 'Payments', 'Communication', 'AI & Translation', 'CRM', 'Lead Generation', 'Custom'];
const OAUTH_ONLY = new Set(['slack', 'wordpress', 'zoho-crm', 'shopify']);
/** Platform services configured once by a super admin in Services. They are
 *  not workspace apps: Google Translate uses the platform key and RealtimeKit
 *  is a platform media service, so they never appear in the workspace Apps
 *  catalogue. */
const SUPER_ADMIN_ONLY_APPS = new Set(['google-translate', 'realtimekit']);
const WORKSPACE_APPS = INTEGRATIONS.filter((def) => !SUPER_ADMIN_ONLY_APPS.has(def.id));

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
  const [connections, setConnections] = useState<Connection[]>([]);
  const [planHas, setPlanHas] = useState(true);
  const [platformOauth, setPlatformOauth] = useState<Record<string, boolean>>({});
  const [platformDisabled, setPlatformDisabled] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<IntegrationDef | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [events, setEvents] = useState<Array<{ id: string; created_at: string; payload: string | null; event_type?: string | null; contact_id?: string | null }>>([]);
  const [saving, setSaving] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [webhookOnly, setWebhookOnly] = useState(false);
  const [webhookUrls, setWebhookUrls] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.listIntegrations();
      setConnections(data.connections ?? []);
      setPlanHas(data.planHasIntegrations !== false);
      setPlatformOauth((data.platformOauth as Record<string, boolean> | undefined) ?? {});
      setPlatformDisabled((data.platformDisabled as Record<string, boolean> | undefined) ?? {});
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load integrations');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // One-click callbacks land back here flagged (?provider=connected|error).
    const connected = /([a-z-]+)=connected/.exec(window.location.hash);
    if (connected) {
      const label = WORKSPACE_APPS.find((i) => i.id === connected[1])?.name ?? connected[1];
      toast({ body: `${label} connected to this workspace` });
      window.history.replaceState(null, '', '#/integrations');
    } else if (/([a-z-]+)=error/.test(window.location.hash)) {
      toast({ body: 'Connect did not complete — please try again (or ask your admin to check the app setup in Services).', type: 'error' });
      window.history.replaceState(null, '', '#/integrations');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connectionOf = (id: string): Connection | undefined => connections.find((c) => c.provider === id);

  const open = async (def: IntegrationDef) => {
    setSelected(def);
    const conn = connectionOf(def.id);
    const next: Record<string, string> = {};
    for (const f of def.fields) {
      next[f.key] = f.type === 'password' ? '' : String(conn?.config?.[f.key] ?? '');
    }
    setDraft(next);
    setAdvancedOpen(false);
    setWebhookOnly(false);
    setEvents([]);
    if (def.webhook) {
      // Provision/fetch this workspace's real webhook URL immediately so no
      // "<token after connecting>" placeholder is ever shown.
      void api.integrationWebhookUrl(def.id)
        .then(({ webhookUrl }) => setWebhookUrls((prev) => ({ ...prev, [def.id]: webhookUrl })))
        .catch(() => { /* plan gate / offline — placeholder fallback */ });
    }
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

  const testLead = async (provider: string) => {
    setSaving(true);
    try {
      const res = await api.testIntegrationLead(provider);
      toast({ body: `Test lead created — ${res.lead?.name || 'Lead'}${res.lead?.email ? ` (${res.lead.email})` : ''} added to CRM with follow-up task` });
      if (selected) {
        const { events: rows } = await api.integrationEvents(selected.id).catch(() => ({ events: [] }));
        setEvents(rows ?? []);
      }
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Test lead failed', type: 'error' });
    } finally {
      setSaving(false);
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
    return conn?.webhookUrl
      ?? webhookUrls[def.id]
      ?? `${window.location.origin}/api/webhooks/integrations/${def.id}/<unavailable — check your plan or retry>`;
  };

  // ── Dialog behaviour derived from provider + admin platform config ──────
  const sel = selected;
  const conn = sel ? connectionOf(sel.id) : undefined;
  const adminReady = (def: IntegrationDef): boolean => !def.adminKey || platformOauth[def.adminKey] === true;

  const adminDisabled = (def: IntegrationDef): boolean =>
    Boolean(def.adminKey && platformDisabled[def.adminKey]);

  const needsAdmin = (def: IntegrationDef): boolean => {
    if (!def.adminKey) return false;
    // Stripe stays usable without admin OAuth (webhook-only); OpenAI falls back to own key.
    if (def.id === 'stripe' || def.id === 'openai') return false;
    if (adminDisabled(def)) return true;
    return !adminReady(def);
  };

  const effectiveFields = (def: IntegrationDef): FieldDef[] => {
    if (def.id === 'openai' && platformOauth.openai === true) return [];
    return def.fields;
  };

  const primaryFields = sel ? effectiveFields(sel).filter((f) => !f.advanced) : [];
  const advancedFields = sel ? effectiveFields(sel).filter((f) => f.advanced) : [];
  const showAdvanced = advancedFields.length > 0 && !(sel?.id === 'stripe' && platformOauth.stripe === true && !webhookOnly);

  const showOneClick = sel && (
    (sel.id === 'slack' || sel.id === 'wordpress' || sel.id === 'zoho-crm' || sel.id === 'shopify') ||
    (sel.id === 'stripe' && platformOauth.stripe === true && !webhookOnly)
  );
  const isOneClickApp = Boolean(sel && (
    sel.id === 'woocommerce' ||
    ['slack', 'wordpress', 'zoho-crm', 'shopify'].includes(sel.id) ||
    (sel.id === 'stripe' && platformOauth.stripe === true && !webhookOnly)
  ));

  const showGenericConnect = (() => {
    if (!sel) return false;
    if (needsAdmin(sel)) return false;
    if (OAUTH_ONLY.has(sel.id)) return false;
    if (sel.id === 'woocommerce') return advancedOpen;
    if (sel.id === 'stripe') return platformOauth.stripe !== true || webhookOnly;
    if (sel.id === 'google-translate') return platformOauth.googleTranslate === true;
    if (sel.id === 'realtimekit') return platformOauth.realtimekit === true;
    return true;
  })();

  const connectLabel = (def: IntegrationDef): string => {
    if (conn) return 'Save';
    if (def.id === 'realtimekit') return 'Enable video calls';
    if (def.id === 'openai' && platformOauth.openai === true) return 'Enable OpenAI';
    if (def.id === 'google-translate') return 'Enable translation';
    if (def.id === 'stripe') return 'Connect webhook-only';
    return 'Connect';
  };

  const renderField = (f: FieldDef) => (
    <TextInput
      key={f.key}
      label={f.label}
      type={f.type === 'password' ? 'password' : 'text'}
      autoComplete={f.type === 'password' ? 'new-password' : 'off'}
      value={draft[f.key] ?? ''}
      onChange={(v) => setDraft((prev) => ({ ...prev, [f.key]: v }))}
      data-testid={`integrations-field-${f.key}`}
    />
  );

  return (
    <div className="ccx-templates ccx-page">
      <div className="ccx-page__header" data-testid="ccx-templates-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Apps</h1>
          <p className="ccx-page__desc">Connect your business apps to this workspace.</p>
        </div>
      </div>
    <p className="ccx-channels__cred-desc" style={{ maxWidth: 720 }}>
      Apps connect this workspace’s own tools — Shopify, Slack, Stripe, Paystack … — so orders, payments and
      conversations stay synced with the same contact records. Where a provider supports OAuth, your admin
      sets the app up once in Services and you only approve access with one click here. No keys or secrets
      needed unless a provider has no OAuth/delegated connect. Platform services such as translation and
      video calling are configured by your super admin under Services, not here.
    </p>

    {!planHas && (
      <div className="ccx-channels__state ccx-integrations__gate" data-testid="integrations-plan-gate">
        <strong>Apps are a paid plan feature (Growth and above).</strong>
        <span>
          Your current plan doesn’t include the <code>integrations</code> feature — connecting Shopify, WooCommerce,
          Paystack, Bachs, Paddle or other apps is locked until you upgrade (a plan feature toggle or workspace
          override can also enable it).
        </span>
        <Button label="View plans" variant="primary" size="sm" onClick={() => { window.location.hash = '#/billing'; }} data-testid="integrations-plan-upgrade" />
      </div>
    )}

    {loading ? (
      <div className="ccx-channels__state" data-testid="integrations-loading">Loading apps…</div>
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
            {WORKSPACE_APPS.filter((d) => d.group === group).map((def) => {
              const c = connectionOf(def.id);
              return (
                <button
                  key={def.id}
                  type="button"
                  className="ccx-channels__card"
                  onClick={() => void open(def)}
                  data-testid={`integrations-card-${def.id}`}
                >
                  <span className="ccx-channels__avatar-wrap ccx-integrations__logo">
                    <AppLogo id={def.id} size={48} label={def.name} />
                  </span>
                  <span className="ccx-channels__name">{def.name}</span>
                  <span className="ccx-templates__body-preview">{def.description}</span>
                  <span className="ccx-integrations__status-row">
                    <span className={`ccx-integrations__status${c ? ' ccx-integrations__status--on' : ''}`} data-testid={`integrations-status-${def.id}`}>
                      {c ? 'Connected' : 'Not connected'}
                    </span>
                    {!planHas && <span className="ccx-integrations__lock" data-testid={`integrations-locked-${def.id}`}>Plan locked</span>}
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
        header={<DialogHeader title={sel?.name ?? ''} onOpenChange={() => setSelected(null)} />}
        content={
          <LayoutContent>
            <div className="ccx-templates__editor">
              {sel?.description && <p className="ccx-channels__cred-desc">{sel.description}</p>}
              {sel && !isOneClickApp && (
                <p className="ccx-channels__cred-desc">
                  <a
                    href={appSetupGuideUrl(sel.id)}
                    target="_blank"
                    rel="noreferrer"
                    data-testid={`integrations-guide-${sel.id}`}
                    data-guide-visibility="public"
                  >
                    View setup guide (with screenshots) →
                  </a>
                </p>
              )}

              {!planHas && (
                <div className="ccx-channels__state ccx-integrations__gate" data-testid="integrations-dialog-gate">
                  <strong>Apps require the Growth plan or higher.</strong>
                  <span>
                    Connecting {sel?.name ?? 'apps'} is locked on the current plan. Upgrade in Billing or ask your admin
                    to enable the <code>integrations</code> feature for this workspace.
                  </span>
                  <Button label="View plans" variant="primary" size="sm" onClick={() => { setSelected(null); window.location.hash = '#/billing'; }} data-testid="integrations-dialog-upgrade" />
                </div>
              )}

              {sel && needsAdmin(sel) && adminDisabled(sel) && (
                <div className="ccx-channels__state ccx-integrations__admin-off" data-testid={`integrations-admin-disabled-${sel.id}`}>
                  {sel.name} has been disabled by your platform admin in Services → Platform OAuth apps. Ask the
                  admin to reactivate it before connecting.
                </div>
              )}
              {sel && needsAdmin(sel) && !adminDisabled(sel) && (
                <div className="ccx-channels__state" data-testid={`integrations-needs-admin-${sel.id}`}>
                  One-click {sel.name} isn’t enabled yet — a super admin needs to add the {sel.name} app in
                  {' '}Services → Platform OAuth apps. No keys will be needed here once that’s done.
                </div>
              )}
              {sel && sel.id === 'stripe' && adminDisabled(sel) && (
                <p className="ccx-channels__cred-desc" data-testid="integrations-stripe-admin-disabled">
                  Stripe one-click OAuth has been disabled by your platform admin — webhook-only connect is still available below.
                </p>
              )}

              {sel && sel.webhook && (
                <div className="ccx-integrations__webhook" data-testid="integrations-webhook">
                  <span className="ccx-templates__field-label">
                    {sel.id === 'shopify' || sel.id === 'woocommerce' ? 'This workspace’s webhook endpoint (registered automatically on connect)' : 'This workspace’s webhook endpoint — point the provider here'}
                  </span>
                  <div className="ccx-integrations__webhook-row">
                    <code>{webhookDisplay(sel)}</code>
                    <Button label="Copy URL" variant="ghost" size="sm" onClick={() => void copy(webhookDisplay(sel))} />
                  </div>
                </div>
              )}

              {primaryFields.map(renderField)}

              {showOneClick && sel && (
                <div className="ccx-channels__cred-actions" data-testid={`integrations-${sel.id}-oneclick`}>
                  {sel.id === 'slack' && (
                    <>
                      <Button label="Connect with Slack (one-click)" variant="primary" size="sm" isDisabled={saving || !planHas} onClick={() => void oneClickConnect('slack')} data-testid="integrations-slack-connect" />
                      {conn && (
                        <Button label="Send test message" variant="ghost" size="sm" isDisabled={saving} onClick={() => void testConnection('slack')} data-testid="integrations-slack-test" />
                      )}
                    </>
                  )}
                  {sel.id === 'wordpress' && (
                    <Button label="Connect WordPress site (one-click)" variant="primary" size="sm" isDisabled={saving || !planHas} onClick={() => void oneClickConnect('wordpress')} data-testid="integrations-wordpress-connect" />
                  )}
                  {sel.id === 'zoho-crm' && (
                    <Button label="Connect with Zoho (one-click)" variant="primary" size="sm" isDisabled={saving || !planHas} onClick={() => void oneClickConnect('zoho-crm', { dataCenter: (draft.dataCenter || 'com').trim().toLowerCase() })} data-testid="integrations-zoho-connect" />
                  )}
                  {sel.id === 'shopify' && (
                    <Button label="Connect with Shopify (one-click)" variant="primary" size="sm" isDisabled={saving || !planHas} onClick={() => void connectShopifyOneClick()} data-testid="integrations-shopify-connect" />
                  )}
                  {sel.id === 'stripe' && (
                    <Button label="Connect with Stripe (one-click)" variant="primary" size="sm" isDisabled={saving || !planHas} onClick={() => void oneClickConnect('stripe')} data-testid="integrations-stripe-connect" />
                  )}
                </div>
              )}

              {sel?.id === 'woocommerce' && !needsAdmin(sel) && (
                <div className="ccx-channels__cred-actions" data-testid="integrations-woo-oneclick">
                  <Button label="Connect with WooCommerce (one-click)" variant="primary" size="sm" isDisabled={saving || !planHas} onClick={() => void connectWooOneClick()} data-testid="integrations-woo-connect" />
                </div>
              )}

              {sel?.id === 'stripe' && platformOauth.stripe === true && !webhookOnly && (
                <button
                  type="button"
                  className="ccx-help-link"
                  data-testid="integrations-stripe-webhook-only-toggle"
                  onClick={() => { setWebhookOnly(true); setAdvancedOpen(true); }}
                  style={{ background: 'none', border: 'none', color: 'var(--color-primary-600)', cursor: 'pointer', padding: 0, marginTop: 8 }}
                >
                  Or connect webhook-only without linking a Stripe account
                </button>
              )}

              {sel?.id === 'stripe' && platformOauth.stripe !== true && !adminDisabled(sel) && (
                <p className="ccx-channels__cred-desc" data-testid="integrations-stripe-admin-hint">
                  Stripe one-click isn’t enabled by your admin yet — you can still connect webhook-only without
                  entering any keys, or ask your admin to configure Stripe in Services.
                </p>
              )}

              {sel?.id === 'openai' && platformOauth.openai === true && (
                <p className="ccx-channels__cred-desc" data-testid="integrations-openai-platform-key">
                  Uses your admin’s platform OpenAI key — no key needed here. Just enable it.
                </p>
              )}
              {sel?.id === 'openai' && conn && (
                <div className="ccx-channels__cred-actions">
                  <Button label="Test connection" variant="ghost" size="sm" isDisabled={saving} onClick={() => void testConnection('openai')} data-testid="integrations-openai-test" />
                </div>
              )}

              {sel?.id === 'dialogflow' && (
                <p className="ccx-channels__cred-desc" data-testid="integrations-dialogflow-note">
                  Dialogflow has no one-click OAuth for this — connect with your own Google service account for this workspace.
                </p>
              )}

              {sel && ['facebook-leads', 'instagram-leads', 'linkedin-leads', 'google-ads', 'tiktok-leads', 'webhook-leads'].includes(sel.id) && conn && (
                <div className="ccx-channels__cred-actions" data-testid="integrations-lead-test-row">
                  <Button label={saving ? 'Sending…' : 'Send test lead'} variant="ghost" size="sm" isDisabled={saving} onClick={() => void testLead(sel.id)} data-testid="integrations-test-lead" />
                  <span className="ccx-channels__cred-desc">Creates a demo lead contact + follow-up task so you can verify the pipeline.</span>
                </div>
              )}

              {showAdvanced && (
                <details
                  data-testid="integrations-advanced"
                  open={advancedOpen}
                  onToggle={(e) => setAdvancedOpen((e.currentTarget as HTMLDetailsElement).open)}
                >
                  <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
                    Advanced — optional verification / manual fallback
                  </summary>
                  {sel?.id === 'woocommerce' && (
                    <p className="ccx-channels__cred-desc">
                      Prefer one-click above. Only use these keys if your store blocks the authorization screen.
                    </p>
                  )}
                  {advancedFields.map(renderField)}
                </details>
              )}

              {(primaryFields.length > 0 || (showAdvanced && advancedFields.length > 0)) && (
                <p className="ccx-channels__cred-desc" data-testid="integrations-security-note">
                  Security: anything you paste here is encrypted at rest, write-only (never shown again or sent to the
                  browser), scoped to this workspace only, and deleted when you disconnect.
                </p>
              )}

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
                  {conn ? (
                    <Button label="Disconnect" variant="ghost" onClick={() => void disconnect()} data-testid="integrations-disconnect" />
                  ) : null}
                  <Button label="Cancel" variant="ghost" onClick={() => setSelected(null)} />
                  {showGenericConnect && sel && (
                    <Button
                      label={connectLabel(sel)}
                      variant="primary"
                      isDisabled={saving || !planHas}
                      onClick={() => void save()}
                      data-testid="integrations-save"
                    />
                  )}
                </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>
  </div>
  );
}
