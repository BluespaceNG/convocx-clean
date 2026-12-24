/**
 * Third Party Services — the admin OAuth services page (AllPost "Admin
 * Console → Services" parity). Page header (title + subheading) sits above
 * a two-pane workspace: a grouped provider catalogue on the left, the
 * selected provider's OAuth app configuration + activation on the right,
 * followed by the platform OAuth apps used by workspace Apps.
 *
 * Config persists through the admin platform-settings API
 * (GET/PATCH /api/admin/settings → platform_settings) under
 * `oauth.<provider>` keys. Every provider / platform app has an explicit
 * Active toggle so a super admin can switch off not-yet-configured providers
 * or disable usage without deleting saved credentials. Callback URLs are
 * derived from the running origin so operators can copy them straight into
 * the provider console.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import { AppLogo } from '../../brand/AppLogo';
import { serviceSetupGuideUrl } from '../guideLinks';
import './pages.css';

const stroke = (children: React.ReactNode, size = 20) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {children}
  </svg>
);

const CopyIcon = () => stroke(<path d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 0 1-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 0 1 1.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 0 0-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 0 1-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 0 0-3.375-3.375h-1.5a1.125 1.125 0 0 1-1.125-1.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H9.75" />);
const EyeIcon = () => stroke(<><path d="M2.036 12.322a1.012 1.012 0 0 1 0-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178Z" /><path d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" /></>);
const EyeSlashIcon = () => stroke(<path d="M3.98 8.223A10.477 10.477 0 0 0 1.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.451 10.451 0 0 1 12 4.5c4.756 0 8.773 3.162 10.065 7.498a10.522 10.522 0 0 1-4.293 5.774M6.228 6.228 3 3m3.228 3.228 3.65 3.65m7.894 7.894L21 21m-3.228-3.228-3.65-3.65m0 0a3 3 0 1 0-4.243-4.243m4.242 4.242L9.88 9.88" />);

/** The provider catalogue — every backend channel platform, grouped by
 *  inbox role. `messaging`/`comments` = what the provider API actually
 *  supports (verified, not assumed): publishing-only networks show their
 *  honest note. The per-platform toggle is the enterprise gate — super admin
 *  decides which socials the inbox supports; borrow list + connect tiles
 *  respect it (persisted as channel.<id>.enabled). */
interface ProviderDef {
  id: string;
  name: string;
  group: 'Social Platforms' | 'Email' | 'Direct / per-channel' | 'Publishing only';
  messaging: boolean;
  comments: boolean;
  capabilityNote: string;
  /** OAuth app-level: config panel with app id/secret + callback URLs. */
  oauth?: { kind: 'meta' | 'gmail' | 'x' | 'tiktok' | 'instagram'; callbackPath: string; callbackLabel: string; apiVersions?: string[]; appIdLabel?: string; appSecretLabel?: string; tierOptions?: string[] };
  /** Manual/credential-per-channel platforms: no app-level config. */
  docsUrl?: string;
}

const PROVIDERS: ProviderDef[] = [
  { id: 'whatsapp', name: 'WhatsApp', group: 'Social Platforms', messaging: true, comments: false, capabilityNote: 'Cloud API DMs', oauth: { kind: 'meta', callbackPath: '/api/channels/oauth/whatsapp/embedded/connect', callbackLabel: 'Embedded signup domain', apiVersions: ['v27.0', 'v26.0', 'v25.0', 'v24.0'], appIdLabel: 'App ID (same Meta app)', appSecretLabel: 'App secret' }, docsUrl: 'https://developers.facebook.com/docs/whatsapp/embedded-signup' },
  { id: 'facebook', name: 'Messenger', group: 'Social Platforms', messaging: true, comments: true, capabilityNote: 'Messenger DMs + post comments', oauth: { kind: 'meta', callbackPath: '/api/channels/oauth/callback', callbackLabel: 'OAuth callback URL', apiVersions: ['v27.0', 'v26.0', 'v25.0', 'v24.0'], appIdLabel: 'App ID', appSecretLabel: 'App secret' }, docsUrl: 'https://developers.facebook.com/apps' },
  { id: 'instagram', name: 'Instagram (via Facebook)', group: 'Social Platforms', messaging: true, comments: true, capabilityNote: 'DMs via a linked Facebook Page + comments', oauth: { kind: 'meta', callbackPath: '/api/channels/oauth/callback', callbackLabel: 'OAuth callback URL', apiVersions: ['v27.0', 'v26.0', 'v25.0', 'v24.0'], appIdLabel: 'Meta App ID', appSecretLabel: 'Meta App secret' }, docsUrl: 'https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login' },
  { id: 'instagram_standalone', name: 'Instagram (standalone)', group: 'Social Platforms', messaging: true, comments: true, capabilityNote: 'Instagram Login DMs + comments — no Facebook Page required', oauth: { kind: 'instagram', callbackPath: '/api/channels/oauth/instagram/callback', callbackLabel: 'OAuth callback URL', appIdLabel: 'Instagram App ID', appSecretLabel: 'Instagram App Secret' }, docsUrl: 'https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login' },
  { id: 'threads', name: 'Threads', group: 'Social Platforms', messaging: false, comments: true, capabilityNote: 'Replies via reply API (no DMs)' },
  { id: 'mastodon', name: 'Mastodon', group: 'Social Platforms', messaging: false, comments: false, capabilityNote: 'Publishing only' },
  { id: 'bluesky', name: 'Bluesky', group: 'Social Platforms', messaging: true, comments: false, capabilityNote: 'chat.bsky DMs via poller (roadmap)' },
  { id: 'email', name: 'Gmail', group: 'Email', messaging: true, comments: false, capabilityNote: 'IMAP/Gmail', oauth: { kind: 'gmail', callbackPath: '/api/channels/oauth/gmail/callback', callbackLabel: 'OAuth callback URL', appIdLabel: 'Google Client ID', appSecretLabel: 'Google Client secret' }, docsUrl: 'https://console.cloud.google.com/apis/credentials' },
  // Direct/per-channel: credentials live on each channel (Channels page),
  // not app-level — the panel links there instead of fake app fields.
  { id: 'telegram', name: 'Telegram', group: 'Direct / per-channel', messaging: true, comments: false, capabilityNote: 'Bot API DMs' },
  { id: 'sms', name: 'SMS', group: 'Direct / per-channel', messaging: true, comments: false, capabilityNote: 'Twilio' },
  { id: 'voice', name: 'Voice', group: 'Direct / per-channel', messaging: true, comments: false, capabilityNote: 'Voice calls' },
  { id: 'website', name: 'Website', group: 'Direct / per-channel', messaging: true, comments: false, capabilityNote: 'Live-chat widget' },
  { id: 'twitter', name: 'Twitter / X', group: 'Direct / per-channel', messaging: true, comments: true, capabilityNote: 'Mentions + replies today; X DMs need dm.read + paid tier', oauth: { kind: 'x', callbackPath: '/api/channels/oauth/x/callback', callbackLabel: 'OAuth callback URL', appIdLabel: 'Client ID', appSecretLabel: 'Client secret', tierOptions: ['pay-as-you-go'] } },
  { id: 'tiktok', name: 'TikTok', group: 'Direct / per-channel', messaging: true, comments: true, capabilityNote: 'Business Messaging API: DMs + comments (open beta, VBA + review)', oauth: { kind: 'tiktok', callbackPath: '/api/channels/oauth/tiktok/callback', callbackLabel: 'OAuth callback URL', appIdLabel: 'Client key', appSecretLabel: 'Client secret' } },
  { id: 'linkedin', name: 'LinkedIn', group: 'Direct / per-channel', messaging: false, comments: false, capabilityNote: 'Member DMs approved-partners only' },
  { id: 'linkedin_page', name: 'LinkedIn Page', group: 'Direct / per-channel', messaging: false, comments: false, capabilityNote: 'Page messaging partner-only' },
  { id: 'youtube', name: 'YouTube', group: 'Publishing only', messaging: false, comments: true, capabilityNote: 'commentThreads list + reply (youtube.force-ssl)' },
  { id: 'pinterest', name: 'Pinterest', group: 'Publishing only', messaging: false, comments: false, capabilityNote: 'No comments/DM endpoints in v5' },
  { id: 'line', name: 'LINE', group: 'Direct / per-channel', messaging: true, comments: false, capabilityNote: 'Messaging API: reply/push + webhooks' },
  { id: 'api', name: 'API', group: 'Direct / per-channel', messaging: true, comments: false, capabilityNote: 'REST + webhooks catch-all' },
];

const GROUPS = ['Social Platforms', 'Email', 'Direct / per-channel', 'Publishing only'] as const;

interface ProviderDraft {
  appId: string;
  appSecret: string;
  apiVersion: string;
  tier: string;
  active: boolean;
  webhooks: boolean;
  /** Enterprise gate: inbox supports this social type (default true). */
  inboxEnabled: boolean;
}

const emptyDraft = (): ProviderDraft => ({ appId: '', appSecret: '', apiVersion: '', tier: '', active: true, webhooks: false, inboxEnabled: true });

const SETTINGS_PREFIX = 'oauth.';
const CHANNEL_PREFIX = 'channel.';
/** Standalone Instagram is a second OAuth setup for the same channel
 *  platform, so its inbox-availability gate shares `channel.instagram.enabled`. */
const channelGateId = (providerId: string): string =>
  providerId === 'instagram_standalone' ? 'instagram' : providerId;

/** Platform OAuth apps for workspace-facing Apps integrations. Registered
 *  ONCE by a super admin here (stored in platform_settings as
 *  `integration.<id>`, DB wins over env vars like SHOPIFY_CLIENT_ID /
 *  SLACK_CLIENT_ID / GOOGLE_TRANSLATE_API_KEY); each workspace then connects
 *  its own account one-click and keeps its own token. */
type PlatformAppDef = {
  id: string;
  label: string;
  kind: 'oauth' | 'apiKey' | 'realtimekit';
  redirectPath?: string;
  description: string;
  fields?: Array<{ key: string; label: string; secret?: boolean }>;
};

const REALTIMEKIT_FIELDS = [
  { key: 'accountId', label: 'Cloudflare Account ID' },
  { key: 'apiToken', label: 'Cloudflare API token (Realtime permission)', secret: true },
  { key: 'appId', label: 'RealtimeKit App ID' },
  { key: 'presetHost', label: 'Host preset name (default group_call_host)' },
  { key: 'presetParticipant', label: 'Participant preset name (default group_call_participant)' },
];

const PLATFORM_APPS: PlatformAppDef[] = [
  { id: 'shopify', label: 'Shopify', kind: 'oauth', redirectPath: '/api/integrations/shopify/callback', description: 'One-click Shopify store connect — orders, customers and refunds sync to the workspace CRM.' },
  { id: 'slack', label: 'Slack', kind: 'oauth', redirectPath: '/api/integrations/slack/callback', description: 'Let workspaces send new-conversation notifications into their own Slack channel.' },
  { id: 'wordpress', label: 'WordPress.com', kind: 'oauth', redirectPath: '/api/integrations/wordpress/callback', description: 'Connect WordPress.com / Jetpack sites with one approve click.' },
  { id: 'zoho-crm', label: 'Zoho CRM', kind: 'oauth', redirectPath: '/api/integrations/zoho-crm/callback', description: 'Read-only CRM sync — customer context with token refresh.' },
  { id: 'stripe', label: 'Stripe (Connect OAuth)', kind: 'oauth', redirectPath: '/api/integrations/stripe/callback', description: 'Read-only Stripe Connect — payments, invoices and subscriptions; webhook auto-registered.' },
  { id: 'google-translate', label: 'Google Translate', kind: 'apiKey', description: 'Platform translation key used by workspace translation.' },
  { id: 'openai', label: 'OpenAI (platform fallback key)', kind: 'apiKey', description: 'AI reply assist / summaries fallback when a workspace has no own key.' },
  { id: 'realtimekit', label: 'Cloudflare RealtimeKit (video calls + screen sharing)', kind: 'realtimekit', fields: REALTIMEKIT_FIELDS, description: 'Video calling broker used by inbox video calls and website-chat calls.' },
];

function appFieldKeys(app: PlatformAppDef): string[] {
  if (app.kind === 'oauth') return ['oauthClientId', 'oauthClientSecret'];
  if (app.kind === 'apiKey') return ['apiKey'];
  return (app.fields ?? REALTIMEKIT_FIELDS).map((f) => f.key);
}

export interface ServicesPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function ServicesPage(_props: ServicesPageProps) {
  const toast = useToast();
  const [selectedId, setSelectedId] = useState<string>(PROVIDERS[0].id);
  const [drafts, setDrafts] = useState<Record<string, ProviderDraft>>({});
  const [showSecret, setShowSecret] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [intApps, setIntApps] = useState<Record<string, Record<string, string>>>({});
  const [intActive, setIntActive] = useState<Record<string, boolean>>({});
  const [intSaved, setIntSaved] = useState<Record<string, boolean>>({});
  const [savingApp, setSavingApp] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const settings = await api.adminSettings();
      const next: Record<string, ProviderDraft> = {};
      for (const provider of PROVIDERS) {
        const raw = settings[`${SETTINGS_PREFIX}${provider.id}`];
        const d = emptyDraft();
        if (raw && typeof raw === 'object') {
          const rec = raw as Record<string, unknown>;
          d.appId = String(rec.appId ?? '');
          d.appSecret = String(rec.appSecret ?? '');
          d.apiVersion = String(rec.apiVersion ?? '');
          d.tier = String(rec.tier ?? '');
          // Missing active on an older saved row stays enabled; explicit
          // false is the super-admin off switch.
          d.active = rec.active !== false;
          d.webhooks = rec.webhooks === true;
        }
        // Enterprise gate never defaults OFF: missing key or unparseable = enabled.
        const gateRaw = settings[`${CHANNEL_PREFIX}${channelGateId(provider.id)}.enabled`];
        d.inboxEnabled = gateRaw === undefined || gateRaw === null ? true : gateRaw === true || gateRaw === 'true';
        try {
          if (typeof gateRaw === 'string') d.inboxEnabled = JSON.parse(gateRaw) as boolean;
          else if (typeof gateRaw === 'boolean') d.inboxEnabled = gateRaw;
        } catch {
          d.inboxEnabled = true;
        }
        next[provider.id] = d;
      }
      setDrafts(next);
      const intNext: Record<string, Record<string, string>> = {};
      const activeNext: Record<string, boolean> = {};
      const savedNext: Record<string, boolean> = {};
      for (const app of PLATFORM_APPS) {
        const raw = settings[`integration.${app.id}`] as Record<string, unknown> | undefined;
        const entry: Record<string, string> = {};
        for (const key of appFieldKeys(app)) entry[key] = String(raw?.[key] ?? '');
        intNext[app.id] = entry;
        activeNext[app.id] = raw ? raw.active !== false : true;
        savedNext[app.id] = Boolean(raw);
      }
      setIntApps(intNext);
      setIntActive(activeNext);
      setIntSaved(savedNext);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const provider = useMemo(() => PROVIDERS.find((p) => p.id === selectedId) ?? PROVIDERS[0], [selectedId]);
  const selectedPlatformApp = useMemo(
    () => (selectedId.startsWith('platform:')
      ? PLATFORM_APPS.find((a) => a.id === selectedId.slice('platform:'.length)) ?? null
      : null),
    [selectedId],
  );
  const draft = drafts[provider.id] ?? emptyDraft();

  const configuredFor = (p: ProviderDef, d: ProviderDraft): boolean =>
    Boolean(p.oauth && d.appId.trim() && d.appSecret.trim());

  const setField = (patch: Partial<ProviderDraft>) => {
    setDrafts((prev) => ({ ...prev, [provider.id]: { ...(prev[provider.id] ?? emptyDraft()), ...patch } }));
  };

  const save = async () => {
    setSaving(true);
    try {
      await api.updateAdminSettings({
        [`${SETTINGS_PREFIX}${provider.id}`]: {
          appId: draft.appId,
          appSecret: draft.appSecret,
          apiVersion: draft.apiVersion,
          tier: draft.tier,
          active: draft.active,
          webhooks: draft.webhooks,
        },
        [`${CHANNEL_PREFIX}${channelGateId(provider.id)}.enabled`]: draft.inboxEnabled,
      });
      toast({ body: `${provider.name} saved` });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const setIntApp = (id: string, patch: Record<string, string>) =>
    setIntApps((prev) => ({ ...prev, [id]: { ...(prev[id] ?? {}), ...patch } }));

  const intConfigured = (app: PlatformAppDef, v: Record<string, string>): boolean => {
    if (app.kind === 'oauth') return Boolean((v.oauthClientId ?? '').trim() && (v.oauthClientSecret ?? '').trim());
    if (app.kind === 'apiKey') return Boolean((v.apiKey ?? '').trim());
    return Boolean((v.accountId ?? '').trim() && (v.apiToken ?? '').trim() && (v.appId ?? '').trim());
  };

  const saveIntApp = async (app: PlatformAppDef) => {
    const v = intApps[app.id] ?? {};
    setSavingApp(app.id);
    try {
      const value: Record<string, unknown> = {};
      for (const key of appFieldKeys(app)) value[key] = String(v[key] ?? '').trim();
      value.active = intActive[app.id] !== false;
      await api.updateAdminSettings({ [`integration.${app.id}`]: value });
      toast({ body: `${app.label} platform app saved${value.active ? ' — active' : ' — inactive'} for workspace Apps` });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSavingApp(null);
    }
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ body: 'Copied to clipboard' });
    } catch {
      toast({ body: 'Copy failed', type: 'error' });
    }
  };

  const callbackUrl = provider.oauth
    ? `${window.location.origin}${provider.oauth.callbackPath}`
    : null;

  const grouped = GROUPS.map((group) => ({
    group,
    providers: PROVIDERS.filter((p) => p.group === group),
  }));

  const providerConfigured = configuredFor(provider, draft);

  const renderPlatformAppPanel = (app: PlatformAppDef) => {
    const v = intApps[app.id] ?? {};
    const active = intActive[app.id] !== false;
    const configured = intConfigured(app, v);
    const saved = Boolean(intSaved[app.id]);
    const ok = configured || saved;
    return (
      <>
        <div className="ccx-services__provider-head" data-testid={`services-platform-${app.id}`}>
          <AppLogo id={app.id} size={44} label={app.label} />
          <div className="ccx-services__provider-titles">
            <div className="ccx-services__provider-title-row">
              <h2 className="ccx-services__provider-name">{app.label}</h2>
              <span className={`ccx-pill ${ok ? 'ccx-pill--ok' : 'ccx-pill--muted'}`}>{ok ? 'Configured' : 'Not configured'}</span>
              <span className={`ccx-pill ${active ? (ok ? 'ccx-pill--ok' : 'ccx-pill--muted') : 'ccx-pill--off'}`}>
                {active ? (ok ? 'Active' : 'Inactive') : 'Disabled'}
              </span>
            </div>
            <p className="ccx-services__provider-sub">{app.description}</p>
            <p className="ccx-services__guide">
              <a
                href={serviceSetupGuideUrl(`platform-${app.id}`)}
                target="_blank"
                rel="noreferrer"
                data-testid={`services-guide-platform-${app.id}`}
                data-guide-visibility="private"
              >
                View admin setup guide (with screenshots) →
              </a>
            </p>
          </div>
        </div>

        <div className="ccx-services__card">
          <h3 className="ccx-services__card-title">Platform app configuration</h3>
          <p className="ccx-services__guide">
            Register this app once for the platform. Saved values are stored in platform settings
            (<code>integration.{app.id}</code>) and override server env vars; workspace admins then connect their own
            account from <a href="#/integrations">Apps</a>. Disable Activation to hide it from every workspace.
          </p>
          <div className="ccx-services__fields">
            {app.kind === 'oauth' && (
              <>
                <div className="ccx-services__field-row">
                  <label className="ccx-services__label" htmlFor={`svc-int-${app.id}-appid`}>{app.label} Client ID</label>
                  <div className="ccx-services__field">
                    <input id={`svc-int-${app.id}-appid`} className="ccx-input" autoComplete="off" value={v.oauthClientId ?? ''} onChange={(e) => setIntApp(app.id, { oauthClientId: e.target.value })} data-testid={`services-platform-${app.id}-clientid`} />
                  </div>
                </div>
                <div className="ccx-services__field-row">
                  <label className="ccx-services__label" htmlFor={`svc-int-${app.id}-secret`}>{app.label} Client secret</label>
                  <div className="ccx-services__field ccx-services__field--secret">
                    <input id={`svc-int-${app.id}-secret`} className="ccx-input" type={showSecret ? 'text' : 'password'} autoComplete="new-password" value={v.oauthClientSecret ?? ''} onChange={(e) => setIntApp(app.id, { oauthClientSecret: e.target.value })} data-testid={`services-platform-${app.id}-secret`} />
                    <button type="button" className="ccx-services__eye" onClick={() => setShowSecret((x) => !x)} aria-label={showSecret ? 'Hide secret' : 'Show secret'}>
                      {showSecret ? <EyeSlashIcon /> : <EyeIcon />}
                    </button>
                  </div>
                </div>
                {app.redirectPath && (
                  <div className="ccx-services__field-row">
                    <span className="ccx-services__label">Redirect URI</span>
                    <div className="ccx-services__field ccx-services__field--callback">
                      <input className="ccx-input" readOnly autoComplete="off" value={`${window.location.origin}${app.redirectPath}`} data-testid={`services-platform-${app.id}-redirect`} />
                      <Button label="Copy redirect URI" isIconOnly variant="ghost" icon={<CopyIcon />} onClick={() => void copy(`${window.location.origin}${app.redirectPath}`)} data-testid={`services-platform-${app.id}-redirect-copy`} />
                    </div>
                  </div>
                )}
              </>
            )}
            {app.kind === 'apiKey' && (
              <div className="ccx-services__field-row">
                <label className="ccx-services__label" htmlFor={`svc-int-${app.id}-apikey`}>{app.label} API key</label>
                <div className="ccx-services__field ccx-services__field--secret">
                  <input id={`svc-int-${app.id}-apikey`} className="ccx-input" type={showSecret ? 'text' : 'password'} autoComplete="new-password" value={v.apiKey ?? ''} onChange={(e) => setIntApp(app.id, { apiKey: e.target.value })} data-testid={`services-platform-${app.id}-apikey`} />
                  <button type="button" className="ccx-services__eye" onClick={() => setShowSecret((x) => !x)} aria-label={showSecret ? 'Hide key' : 'Show key'}>
                    {showSecret ? <EyeSlashIcon /> : <EyeIcon />}
                  </button>
                </div>
              </div>
            )}
            {app.kind === 'realtimekit' && (app.fields ?? REALTIMEKIT_FIELDS).map((f) => (
              <div className="ccx-services__field-row" key={f.key}>
                <label className="ccx-services__label" htmlFor={`svc-int-${app.id}-${f.key}`}>{f.label}</label>
                <div className="ccx-services__field">
                  <input id={`svc-int-${app.id}-${f.key}`} className="ccx-input" type={f.secret && !showSecret ? 'password' : 'text'} autoComplete={f.secret ? 'new-password' : 'off'} value={v[f.key] ?? ''} onChange={(e) => setIntApp(app.id, { [f.key]: e.target.value })} data-testid={`services-platform-${app.id}-${f.key}`} />
                </div>
              </div>
            ))}
            <div className="ccx-services__field-row">
              <span className="ccx-services__label">Activation</span>
              <div className="ccx-services__field ccx-services__field--wrap">
                <label className="ccx-services__toggle">
                  <input
                    type="checkbox"
                    checked={active}
                    onChange={(e) => setIntActive((prev) => ({ ...prev, [app.id]: e.target.checked }))}
                    data-testid={`services-platform-${app.id}-active`}
                  />
                  <span>{active ? 'Active — available to workspace Apps' : 'Disabled — hidden from all workspaces'}</span>
                </label>
              </div>
            </div>
          </div>
          <div className="ccx-services__card-actions">
            <span className="ccx-services__hint">Blank fields fall back to server env vars. Activation applies when saved.</span>
            <Button
              label={`Save ${app.label}`}
              variant="primary"
              isDisabled={savingApp === app.id}
              onClick={() => void saveIntApp(app)}
              data-testid={`services-platform-${app.id}-save`}
            />
          </div>
        </div>
      </>
    );
  };

  return (
    <div className="ccx-services ccx-page">
      <div className="ccx-page__header" data-testid="ccx-services-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Services</h1>
          <p className="ccx-page__desc">
            Provider OAuth configuration for admins — register each app once, then activate or disable usage per provider.
          </p>
        </div>
        <div className="ccx-page__actions">
          <Button label="Refresh" variant="ghost" size="sm" onClick={() => void load()} data-testid="services-refresh" />
        </div>
      </div>

      <div className="ccx-services__body">
        <aside className="ccx-services__nav" data-testid="services-nav" aria-label="OAuth providers">
          {grouped.map(({ group, providers }) => (
            <div key={group} className="ccx-services__group">
              <div className="ccx-services__group-label">{group}</div>
              {providers.map((p) => {
                const d = drafts[p.id];
                const isOauth = Boolean(p.oauth);
                const cfg = d && isOauth ? Boolean(d.appId.trim() && d.appSecret.trim()) : false;
                const off = Boolean(d && d.active === false);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`ccx-services__item${p.id === selectedId ? ' is-active' : ''}`}
                    onClick={() => {
                      setSelectedId(p.id);
                      setShowSecret(false);
                    }}
                    data-testid={`services-item-${p.id}`}
                  >
                    <AppLogo id={p.id} size={24} label={p.name} />
                    <span className="ccx-services__item-name">{p.name}</span>
                    {isOauth && (
                      <span
                        className={`ccx-services__item-dot${off ? ' is-off' : cfg ? ' is-on' : ' is-idle'}`}
                        title={off ? 'OAuth disabled' : cfg ? 'Configured & active' : 'Awaiting credentials'}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          ))}
          <div className="ccx-services__group" data-testid="services-platform-group">
            <div className="ccx-services__group-label">Platform apps</div>
            {PLATFORM_APPS.map((app) => {
              const active = intActive[app.id] !== false;
              const ok = intConfigured(app, intApps[app.id] ?? {}) || Boolean(intSaved[app.id]);
              return (
                <button
                  key={app.id}
                  type="button"
                  className={`ccx-services__item${selectedId === `platform:${app.id}` ? ' is-active' : ''}`}
                  onClick={() => {
                    setSelectedId(`platform:${app.id}`);
                    setShowSecret(false);
                  }}
                  data-testid={`services-item-platform-${app.id}`}
                >
                  <AppLogo id={app.id} size={24} label={app.label} />
                  <span className="ccx-services__item-name">{app.label}</span>
                  <span
                    className={`ccx-services__item-dot${!active ? ' is-off' : ok ? ' is-on' : ' is-idle'}`}
                    title={!active ? 'Disabled' : ok ? 'Configured & active' : 'Awaiting credentials'}
                  />
                </button>
              );
            })}
          </div>
        </aside>

        <section className="ccx-services__panel" data-testid="services-panel">
          {loading ? (
            <div className="ccx-services__state">Loading services…</div>
          ) : error ? (
            <div className="ccx-services__state ccx-services__state--error">
              {error}
              <Button label="Retry" variant="ghost" onClick={() => void load()} />
            </div>
          ) : selectedPlatformApp ? (
            renderPlatformAppPanel(selectedPlatformApp)
          ) : (
            <>
              <div className="ccx-services__provider-head">
                <AppLogo id={provider.id} size={44} label={provider.name} />
                <div className="ccx-services__provider-titles">
                  <div className="ccx-services__provider-title-row">
                    <h2 className="ccx-services__provider-name">{provider.name}</h2>
                    {provider.oauth && (
                      <>
                        <span className={`ccx-pill ${providerConfigured ? 'ccx-pill--ok' : 'ccx-pill--muted'}`}>
                          {providerConfigured ? 'Configured' : 'Not configured'}
                        </span>
                        <span className={`ccx-pill ${draft.active ? (providerConfigured ? 'ccx-pill--ok' : 'ccx-pill--muted') : 'ccx-pill--off'}`} data-testid={`services-${provider.id}-active-status`}>
                          {draft.active ? (providerConfigured ? 'Active' : 'Awaiting credentials') : 'Disabled'}
                        </span>
                      </>
                    )}
                  </div>
                  <p className="ccx-services__provider-sub">
                    {provider.oauth
                      ? 'Provider OAuth configuration — app credentials, callback URL and activation.'
                      : `${provider.capabilityNote} — connected per channel from Social Accounts.`}
                  </p>
                  <p className="ccx-services__guide">
                    <a
                      href={serviceSetupGuideUrl(provider.id)}
                      target="_blank"
                      rel="noreferrer"
                      data-testid={`services-guide-${provider.id}`}
                      data-guide-visibility="private"
                    >
                      View setup guide (with screenshots) →
                    </a>
                  </p>
                </div>
              </div>

              <div className="ccx-services__card" data-testid={`services-capability-${provider.id}`}>
                <div className="ccx-services__card-head">
                  <div>
                    <h3 className="ccx-services__card-title">Inbox support</h3>
                    <p className="ccx-services__guide" data-testid={`services-capability-note-${provider.id}`}>
                      Inbox: {provider.messaging ? 'messages' : 'no DMs'}{provider.comments ? ' + comments' : ''} — {provider.capabilityNote}.
                    </p>
                  </div>
                </div>
                <div className="ccx-services__field-row">
                  <span className="ccx-services__label">Inbox availability</span>
                  <div className="ccx-services__field ccx-services__field--wrap">
                    <label className="ccx-services__check">
                      <input
                        type="checkbox"
                        checked={draft.inboxEnabled}
                        onChange={(e) => setField({ inboxEnabled: e.target.checked })}
                        data-testid={`services-${provider.id}-inbox`}
                      />
                      <span>Enabled in inbox</span>
                    </label>
                    <Button label="Save" variant="primary" size="sm" isDisabled={saving} onClick={() => void save()} data-testid={`services-${provider.id}-inbox-save`} />
                  </div>
                </div>
              </div>

              {provider.oauth ? (
                <>
                  <div className="ccx-services__card" data-testid={`services-oauth-${provider.id}`}>
                    <h3 className="ccx-services__card-title">Provider OAuth configuration</h3>
                    <p className="ccx-services__guide">
                      Follow the{' '}
                      {provider.docsUrl ? (
                        <a href={provider.docsUrl} target="_blank" rel="noreferrer">provider setup guide</a>
                      ) : (
                        'provider setup guide'
                      )}{' '}
                      to create an app and get your {provider.oauth.appIdLabel ?? 'App ID'} and {provider.oauth.appSecretLabel ?? 'app secret'}.
                    </p>

                    <div className="ccx-services__fields">
                      <div className="ccx-services__field-row">
                        <label className="ccx-services__label" htmlFor={`svc-${provider.id}-appid`}>
                          {provider.oauth.appIdLabel ?? 'App ID'} <span className="ccx-services__req">*</span>
                        </label>
                        <div className="ccx-services__field">
                          <input
                            id={`svc-${provider.id}-appid`}
                            className="ccx-input"
                            autoComplete="off"
                            value={draft.appId}
                            onChange={(e) => setField({ appId: e.target.value })}
                            data-testid={`services-${provider.id}-appid`}
                          />
                        </div>
                      </div>

                      <div className="ccx-services__field-row">
                        <label className="ccx-services__label" htmlFor={`svc-${provider.id}-secret`}>
                          {provider.oauth.appSecretLabel ?? 'App secret'} <span className="ccx-services__req">*</span>
                        </label>
                        <div className="ccx-services__field ccx-services__field--secret">
                          <input
                            id={`svc-${provider.id}-secret`}
                            className="ccx-input"
                            autoComplete="new-password"
                            type={showSecret ? 'text' : 'password'}
                            value={draft.appSecret}
                            onChange={(e) => setField({ appSecret: e.target.value })}
                            data-testid={`services-${provider.id}-secret`}
                          />
                          <button
                            type="button"
                            className="ccx-services__eye"
                            onClick={() => setShowSecret((v) => !v)}
                            aria-label={showSecret ? 'Hide app secret' : 'Show app secret'}
                          >
                            {showSecret ? <EyeSlashIcon /> : <EyeIcon />}
                          </button>
                        </div>
                      </div>

                      {provider.oauth.tierOptions && (
                        <div className="ccx-services__field-row">
                          <label className="ccx-services__label" htmlFor={`svc-${provider.id}-tier`}>
                            Tier
                          </label>
                          <div className="ccx-services__field">
                            <select
                              id={`svc-${provider.id}-tier`}
                              className="ccx-input"
                              value={draft.tier}
                              onChange={(e) => setField({ tier: e.target.value })}
                              data-testid={`services-${provider.id}-tier`}
                            >
                              <option value="">Select tier</option>
                              {provider.oauth.tierOptions.map((v) => (
                                <option key={v} value={v}>{v}</option>
                              ))}
                            </select>
                          </div>
                        </div>
                      )}

                      {provider.oauth.apiVersions && (
                        <div className="ccx-services__field-row">
                          <label className="ccx-services__label" htmlFor={`svc-${provider.id}-version`}>
                            API Version
                          </label>
                          <div className="ccx-services__field">
                            <select
                              id={`svc-${provider.id}-version`}
                              className="ccx-input"
                              value={draft.apiVersion}
                              onChange={(e) => setField({ apiVersion: e.target.value })}
                              data-testid={`services-${provider.id}-version`}
                            >
                              <option value="">Select version</option>
                              {provider.oauth.apiVersions.map((v) => (
                                <option key={v} value={v}>{v}</option>
                              ))}
                            </select>
                          </div>
                        </div>
                      )}

                      <div className="ccx-services__field-row">
                        <span className="ccx-services__label">Activation</span>
                        <div className="ccx-services__field ccx-services__field--wrap">
                          <label className="ccx-services__toggle">
                            <input
                              type="checkbox"
                              checked={draft.active}
                              onChange={(e) => setField({ active: e.target.checked })}
                              data-testid={`services-${provider.id}-active`}
                            />
                            <span>{draft.active ? 'OAuth active — workspaces can connect' : 'OAuth disabled — hidden from workspaces'}</span>
                          </label>
                        </div>
                      </div>

                      <div className="ccx-services__field-row">
                        <span className="ccx-services__label">Webhooks</span>
                        <div className="ccx-services__field">
                          <label className="ccx-services__check">
                            <input
                              type="checkbox"
                              checked={draft.webhooks}
                              onChange={(e) => setField({ webhooks: e.target.checked })}
                              data-testid={`services-${provider.id}-webhooks`}
                            />
                            <span>Enable webhooks</span>
                          </label>
                        </div>
                      </div>
                    </div>

                    <div className="ccx-services__card-actions">
                      <span className="ccx-services__hint">
                        Disabled providers reject new OAuth connects even with saved credentials.
                      </span>
                      <Button
                        label="Save provider"
                        variant="primary"
                        isDisabled={saving}
                        onClick={() => void save()}
                        data-testid={`services-${provider.id}-save`}
                      />
                    </div>
                  </div>

                  {callbackUrl && (
                    <div className="ccx-services__card" data-testid="services-callbacks">
                      <h3 className="ccx-services__card-title">Callback URLs</h3>
                      <p className="ccx-services__guide">Copy this URL into the provider's OAuth / redirect settings.</p>
                      <div className="ccx-services__callback">
                        <div className="ccx-services__callback-label">{provider.oauth.callbackLabel}</div>
                        <div className="ccx-services__callback-row">
                          <input className="ccx-input" readOnly value={callbackUrl} data-testid={`services-${provider.id}-callback`} />
                          <Button label="Copy callback URL" isIconOnly variant="ghost" icon={<CopyIcon />} onClick={() => void copy(callbackUrl)} />
                        </div>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="ccx-services__card" data-testid={`services-perchannel-${provider.id}`}>
                  <h3 className="ccx-services__card-title">Per-channel setup</h3>
                  <p className="ccx-services__guide">
                    {provider.name} connects per channel — set its credentials when you add the channel in{' '}
                    <a href="#/channels">Channels</a>. There is no app-level configuration.
                  </p>
                  <Button label="Go to Channels" variant="primary" onClick={() => { window.location.hash = '#/channels'; }} />
                </div>
              )}

            </>
          )}
        </section>
      </div>
    </div>
  );
}
