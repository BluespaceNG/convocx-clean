/**
 * Channels — the connected-accounts grid (AllPost "Social Accounts" parity).
 *
 * End-user channel management: toolbar (Connect account / Manage groups /
 * Search / Filters), an account-card grid with per-account actions, and the
 * connect flow driven by the platform catalogue from the backend
 * (listChannelPlatforms → dynamic credential form → createChannel).
 *
 * All colours come from brand.json tokens (channel colours, neutrals) —
 * no raw values, per the single-source rule.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Dialog,
  DialogHeader,
  DropdownMenu,
  DropdownMenuItem,
  Layout,
  LayoutContent,
  TextInput,
  useToast,
} from '@astryxdesign/core';
import { api } from '../../inbox/api';
import type { Channel, ChannelPlatform } from '../../inbox/types';
import { isAllPostBundleHost } from '../../brand/hostMode';

/** Backend OAuth mapping for one-click connect (AllPost-style). Keys are
 *  *display-tile* ids — tiles are split by connect method, not vendor:
 *  Gmail OAuth (`gmail`) vs custom IMAP/SMTP (`email_custom`). WhatsApp
 *  uses Embedded Signup directly (single step). */
const OAUTH_KINDS: Record<string, { kind: 'meta' | 'gmail' | 'x' | 'tiktok' | 'instagram'; platform: string; label: string }> = {
  facebook: { kind: 'meta', platform: 'facebook', label: 'Messenger' },
  instagram: { kind: 'meta', platform: 'instagram', label: 'Instagram' },
  instagram_standalone: { kind: 'instagram', platform: 'instagram', label: 'Instagram' },
  gmail: { kind: 'gmail', platform: 'email', label: 'Google' },
  twitter: { kind: 'x', platform: 'twitter', label: 'X' },
  tiktok: { kind: 'tiktok', platform: 'tiktok', label: 'TikTok' },
};

/** Tiles that never show credential fields or a manual Connect button.
 *  `gmail` = Google OAuth (direct launch), `whatsapp` = Embedded Signup
 *  (direct launch — single step, no intermediate dialog).
 *  `email_custom` is the manual IMAP/SMTP tile. WhatsApp Voice was removed
 *  per user request — voice is negotiated inside the WhatsApp flow. */
const OAUTH_ONLY_TILES = new Set(['facebook', 'instagram', 'instagram_standalone', 'gmail', 'whatsapp', 'twitter', 'tiktok']);

/** WhatsApp Embedded Signup (Meta) — loads the FB SDK and launches Meta's
 *  signup widget (the same flow AllPost uses); the result is provisioned
 *  through /api/channels/oauth/whatsapp/embedded/connect. Voice calling is
 *  requested as part of the session features. */
interface EmbeddedConfig {
  configured: boolean;
  appId?: string;
  version?: string;
  onboardUrl?: string | null;
  hasSystemToken?: boolean;
}

/** Per-platform OAuth readiness, checked when a platform is picked so the
 *  dialog shows one-click only where the backend is actually configured. */
type OauthReadiness =
  | { status: 'unchecked' }
  | { status: 'checking' }
  | { status: 'ready' }
  | { status: 'unavailable'; note?: string };

/** Display tile: one connect path per tile. OAuth tiles launch directly;
 *  manual tiles open the credential form. `backendId` is what the API receives. */
interface DisplayTile {
  syntheticId: string;
  backendId: string;
  iconId?: string;
  name: string;
  description?: string;
  fields: ChannelPlatform['fields'];
  oauthKind?: 'meta' | 'gmail' | 'x' | 'tiktok' | 'instagram';
  oauthLabel?: string;
  embeddedVoice?: boolean;
}

import { platformIcon } from '../../brand/platformIcons';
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

const PlusIcon = () => stroke(<path d="M12 4.5v15m7.5-7.5h-15" />);
const SearchIcon = () => stroke(<path d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />);
const FunnelIcon = () => stroke(<path d="M12 3c2.755 0 5.455.232 8.083.678.533.09.917.556.917 1.096v1.044a2.25 2.25 0 0 1-.659 1.591l-5.432 5.432a2.25 2.25 0 0 0-.659 1.591v2.927a2.25 2.25 0 0 1-1.244 2.013L9.75 21v-6.568a2.25 2.25 0 0 0-.659-1.591L3.659 7.409A2.25 2.25 0 0 1 3 5.818V4.774c0-.54.384-1.006.917-1.096A48.32 48.32 0 0 1 12 3Z" />);
const DotsIcon = () => stroke(<path d="M12 6.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5ZM12 12.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5ZM12 18.75a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5Z" />);
const PencilIcon = () => stroke(<path d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" />);
const RefreshIcon = () => stroke(<path d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" />);
const TrashIcon = () => stroke(<path d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />);

/** Platform display metadata — colour tokens from brand.json; unknown
 *  platforms fall back to the neutral badge. */
function platformVar(platform: string): string {
  return `var(--color-channel-${platform}, var(--color-neutral-300))`;
}

const WIDGET_PREVIEW_PLACEHOLDER = 'Your website preview — the chat bubble sits where visitors will see it.';

function widgetEmbedSnippetFor(key: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://app.convocx.com';
  return `<script src="${origin}/widget/widget.js?v=9" defer></script>
<script>
  (function () {
    function initWidget() {
      if (window.ConvoCXWidget) window.ConvoCXWidget.init({
        siteKey: '${key}',
        apiBase: '${origin}/api',
      });
    }
    // The widget bundle is deferred: it loads AFTER this inline script runs,
    // so init must wait for DOMContentLoaded (deferred scripts run before it).
    if (document.readyState !== 'loading') initWidget();
    else document.addEventListener('DOMContentLoaded', initWidget);
  })();
</script>`;
}

function widgetPreviewDoc(opts: {
  color: string;
  title: string;
  greeting: string;
  position: 'left' | 'right';
  logoVariant: 'default' | 'inverted';
  preChatEnabled: boolean;
  fields: Array<{ key: string; label: string; required: boolean }>;
  customFields: Array<{ key: string; label: string; required: boolean; type: 'text' | 'email' | 'phone' | 'number' }>;
}): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://app.convocx.com';
  const initCfg = {
    siteKey: 'preview',
    apiBase: `${origin}/api`,
    primaryColor: opts.color,
    title: opts.title || undefined,
    greeting: opts.greeting || undefined,
    position: opts.position,
    logoVariant: opts.logoVariant,
    preChat: {
      enabled: opts.preChatEnabled,
      fields: [
        ...opts.fields,
        ...opts.customFields
          .filter((f) => f.label.trim())
          .map((f) => ({ key: f.key, label: f.label.trim(), required: f.required, type: f.type })),
      ],
    },
  };
  const serialized = JSON.stringify(initCfg).replace(/</g, '\\u003c');
  return `<!doctype html><html><body style="margin:0;font-family:sans-serif;background:#f3f4f6"><p style="padding:16px;color:#6b7280">${WIDGET_PREVIEW_PLACEHOLDER}</p><script src="${origin}/widget/widget.js?v=9" defer><\/script><script>(function(){var cfg=${serialized};function go(){if(window.ConvoCXWidget)window.ConvoCXWidget.init(cfg);}if(document.readyState!=='loading')go();else document.addEventListener('DOMContentLoaded',go);})();<\/script></body></html>`;
}

export interface ChannelsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function ChannelsPage(_props: ChannelsPageProps) {
  const toast = useToast();
  const bundleHost = isAllPostBundleHost();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [platforms, setPlatforms] = useState<ChannelPlatform[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterPlatform, setFilterPlatform] = useState<string | null>(null);
  const [filterGroup, setFilterGroup] = useState<string>('all'); // all | none | <group name>
  const [needsReauthOnly, setNeedsReauthOnly] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState<ChannelPlatform | null>(null);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [oauthReady, setOauthReady] = useState<OauthReadiness>({ status: 'unchecked' });
  const [selectedTile, setSelectedTile] = useState<DisplayTile | null>(null);
  const [embeddedCfg, setEmbeddedCfg] = useState<EmbeddedConfig | null>(null);
  const [embeddedBusy, setEmbeddedBusy] = useState(false);
  const [waManualOpen, setWaManualOpen] = useState(false);
  const [waPhoneId, setWaPhoneId] = useState('');
  const [renaming, setRenaming] = useState<Channel | null>(null);
  const [widgetChannel, setWidgetChannel] = useState<Channel | null>(null);
  const [widgetTitle, setWidgetTitle] = useState('');
  const [widgetGreeting, setWidgetGreeting] = useState('');
  const [widgetColor, setWidgetColor] = useState('#1db954');
  const [widgetPreEnabled, setWidgetPreEnabled] = useState(true);
  const [widgetPosition, setWidgetPosition] = useState<'left' | 'right'>('right');
  const [widgetLogoVariant, setWidgetLogoVariant] = useState<'default' | 'inverted'>('default');
  const [widgetCustomFields, setWidgetCustomFields] = useState<Array<{ key: string; label: string; type: 'text' | 'email' | 'phone' | 'number'; required: boolean }>>([]);
  const [widgetFields, setWidgetFields] = useState<Array<{ key: 'name' | 'email' | 'phone'; label: string; required: boolean }>>([
    { key: 'name', label: 'Your name', required: false },
    { key: 'email', label: 'Email address', required: true },
    { key: 'phone', label: 'Phone (optional)', required: false },
  ]);
  const [widgetAiEnabled, setWidgetAiEnabled] = useState(false);
  const [widgetAiKnowledgeBase, setWidgetAiKnowledgeBase] = useState(true);
  const [widgetAiCustomerRecords, setWidgetAiCustomerRecords] = useState(true);
  const [widgetSaving, setWidgetSaving] = useState(false);
  const [widgetCreateOpen, setWidgetCreateOpen] = useState(false);
  const [widgetCreateName, setWidgetCreateName] = useState('');
  const [renameValue, setRenameValue] = useState('');
  /** Credential patch for the Update dialog (merge semantics on the API). */
  const [renameCreds, setRenameCreds] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState<Channel | null>(null);

  /** B-2 borrow catalog: AllPost workspaces' connected socials for one-click
   *  adoption. idle → loading → ready | unlinked | error. */
  interface BorrowedAccount {
    uuid: string;
    workspaceUuid: string;
    name: string;
    username?: string | null;
    provider: string;
    providerId: string;
    avatarUrl?: string | null;
    authorized: boolean;
    platform: string | null;
    manageable: boolean;
    manageUrl: string;
    inboxCapable?: boolean;
    capabilityNote?: string;
    adminEnabled?: boolean;
    borrowable?: boolean;
  }
  const [borrowed, setBorrowed] = useState<
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'unlinked' }
    | { status: 'error'; message: string }
    | { status: 'ready'; accounts: BorrowedAccount[] }
  >({ status: 'idle' });
  const [linkingUuid, setLinkingUuid] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ch, pf] = await Promise.all([api.listChannels(), api.listPlatforms()]);
      setChannels(ch.channels);
      setPlatforms(pf.platforms);
      // Service liveness (AllPost is_service_active.*): probe each OAuth
      // backend once so unconfigured providers hide their tiles + show the
      // unconfigured notice instead of dead buttons.
      await Promise.allSettled([
        api.oauthStatus('meta').then((s) => setServiceCfg((p) => ({ ...p, meta: s.configured }))),
        api.oauthStatus('gmail').then((s) => setServiceCfg((p) => ({ ...p, gmail: s.configured }))),
        api.oauthStatus('x').catch(() => ({ configured: false })).then((s) => setServiceCfg((p) => ({ ...p, x: (s as { configured: boolean }).configured }))),
        api.oauthStatus('instagram')
          .then((s) => setServiceCfg((p) => ({ ...p, instagramStandalone: s.configured === true && s.active !== false })))
          .catch(() => setServiceCfg((p) => ({ ...p, instagramStandalone: false }))),
        api.whatsappEmbeddedConfig().then((s) => setServiceCfg((p) => ({ ...p, whatsapp: s.configured }))),
      ]);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Failed to load channels', type: 'error' });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBorrowed = useCallback(async () => {
    setBorrowed({ status: 'loading' });
    try {
      const res = await api.listAllpostAccounts();
      setBorrowed({ status: 'ready', accounts: res.accounts ?? [] });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      const status = (err as { status?: number })?.status;
      if (status === 403 || /not linked|ALLPOST_NOT_LINKED/i.test(msg)) {
        setBorrowed({ status: 'unlinked' });
      } else {
        setBorrowed({ status: 'error', message: 'Could not reach AllPost — native connect below still works.' });
      }
    }
  }, []);

  const linkBorrowed = useCallback(async (account: BorrowedAccount) => {
    setLinkingUuid(account.uuid);
    try {
      await api.createAllpostLink({ mixpostAccountUuid: account.uuid, name: account.name });
      await load();
      setBorrowed((prev) => {
        if (prev.status !== 'ready') return prev;
        return { status: 'ready', accounts: prev.accounts.filter((a) => a.uuid !== account.uuid) };
      });
      toast({ body: `“${account.name}” connected from AllPost.` });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not link that account.', type: 'error' });
    } finally {
      setLinkingUuid(null);
    }
  }, [load, toast]);

  useEffect(() => {
    void load();
    if (bundleHost) void loadBorrowed();
    // OAuth return state: providers redirect back to #/channels?meta|email=…
    // (hash router tolerates the query). Surface it once, then clean the URL.
    const m = window.location.hash.match(/[#&?](meta|email)=([^&]*)/);
    if (m) {
      const kind = m[1];
      const status = m[2];
      const reasonMatch = window.location.hash.match(/reason=([^&]*)/);
      const reason = reasonMatch ? decodeURIComponent(reasonMatch[1].replace(/\+/g, ' ')) : '';
      if (status === 'connected' || status === 'reconnected') {
        toast({ body: 'Channel connected successfully.' });
      } else if (status === 'denied') {
        toast({ body: `Connect cancelled${reason ? `: ${reason}` : '.'}`, type: 'error' });
      } else {
        toast({ body: reason || `${kind} connect failed — please try again.`, type: 'error' });
      }
      const cleanHash = window.location.hash.split('?')[0];
      window.history.replaceState(null, '', window.location.pathname + window.location.search + cleanHash);
      void load();
      if (bundleHost) void loadBorrowed();
      return;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, loadBorrowed, bundleHost]);

  const groupOf = (c: Channel): string => (c.platformMetadata?.group as string | undefined) ?? '';
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return channels.filter((c) => {
      if (filterPlatform && c.platform !== filterPlatform) return false;
      if (filterGroup === 'none' && groupOf(c)) return false;
      if (filterGroup !== 'all' && filterGroup !== 'none' && groupOf(c) !== filterGroup) return false;
      if (needsReauthOnly && c.connectionStatus === 'connected') return false;
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || c.platform.toLowerCase().includes(q);
    });
  }, [channels, search, filterPlatform, filterGroup, needsReauthOnly]);

  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of channels) {
      const g = groupOf(c);
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [channels]);

  const platformCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of channels) counts.set(c.platform, (counts.get(c.platform) ?? 0) + 1);
    return [...counts.entries()];
  }, [channels]);

  const reauthCount = useMemo(() => channels.filter((c) => c.connectionStatus !== 'connected').length, [channels]);
  const activeFilterCount = (filterPlatform ? 1 : 0) + (filterGroup !== 'all' ? 1 : 0) + (needsReauthOnly ? 1 : 0);

  const connect = async () => {
    if (!selectedPlatform || !selectedTile) return;
    setSaving(true);
    try {
      const missing = selectedPlatform.fields
        ?.filter((f) => f.required && !credentials[f.key]?.trim())
        .map((f) => f.label);
      if (missing?.length) {
        toast({ body: `Fill in: ${missing.join(', ')}`, type: 'error' });
        setSaving(false);
        return;
      }
      // Email-family tiles all reuse the backend `email` platform; the tile
      // id rides in metadata so replies route via the right provider path.
      const emailFamily = ['email_custom', 'outlook', 'zoho', 'gmail'];
      const backendId = emailFamily.includes(selectedTile.syntheticId) ? 'email' : selectedTile.backendId;
      const creds = emailFamily.includes(selectedTile.syntheticId) && selectedTile.syntheticId !== 'gmail'
        ? { ...credentials, emailProvider: selectedTile.syntheticId === 'email_custom' ? 'imap' : selectedTile.syntheticId }
        : credentials;
      await api.createChannel({ name: selectedTile.name, platform: backendId, credentials: creds });
      toast({ body: `${selectedTile.name} connected` });
      setConnectOpen(false);
      setSelectedPlatform(null);
      setSelectedTile(null);
      setCredentials({});
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Connect failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const openWidgetSettings = (ch: Channel) => {
    const meta = (ch.platformMetadata ?? {}) as Record<string, unknown>;
    setWidgetChannel(ch);
    setWidgetTitle(String(meta.widgetTitle ?? ''));
    setWidgetGreeting(String(meta.greeting ?? ''));
    setWidgetColor(String(meta.primaryColor ?? '#1db954'));
    const pc = (meta.preChat ?? {}) as { enabled?: unknown; fields?: unknown; customFields?: unknown };
    setWidgetPreEnabled(pc.enabled !== false);
    setWidgetPosition(meta.widgetPosition === 'left' ? 'left' : 'right');
    setWidgetLogoVariant(meta.widgetLogoVariant === 'inverted' ? 'inverted' : 'default');
    const ai = (meta.ai ?? {}) as { enabled?: unknown; knowledgeBase?: unknown; customerRecords?: unknown };
    setWidgetAiEnabled(ai.enabled === true);
    setWidgetAiKnowledgeBase(ai.knowledgeBase !== false);
    setWidgetAiCustomerRecords(ai.customerRecords !== false);
    setWidgetCustomFields(
      Array.isArray(pc.customFields)
        ? (pc.customFields as Array<Record<string, unknown>>)
            .filter((f) => f && typeof f.key === 'string' && typeof f.label === 'string')
            .map((f) => ({
              key: String(f.key),
              label: String(f.label),
              type: (['text', 'email', 'phone', 'number'].includes(String(f.type)) ? String(f.type) : 'text') as 'text' | 'email' | 'phone' | 'number',
              required: f.required === true,
            }))
        : [],
    );
    const defaults = [
      { key: 'name' as const, label: 'Your name', required: false },
      { key: 'email' as const, label: 'Email address', required: true },
      { key: 'phone' as const, label: 'Phone (optional)', required: false },
    ];
    setWidgetFields(Array.isArray(pc.fields)
      ? defaults.map((d) => {
          const hit = (pc.fields as Array<Record<string, unknown>>).find((f) => f.key === d.key);
          return hit ? { key: d.key, label: String(hit.label || d.label), required: hit.required === true } : d;
        })
      : defaults);
  };

  const saveWidgetSettings = async () => {
    if (!widgetChannel) return;
    setWidgetSaving(true);
    try {
      await api.updateChannel(widgetChannel.id, {
        widgetConfig: {
          widgetTitle: widgetTitle.trim() || undefined,
          greeting: widgetGreeting.trim() || undefined,
          primaryColor: widgetColor,
          widgetPosition,
          widgetLogoVariant,
          ai: { enabled: widgetAiEnabled, knowledgeBase: widgetAiKnowledgeBase, customerRecords: widgetAiCustomerRecords },
          preChat: { enabled: widgetPreEnabled, fields: widgetFields, customFields: widgetCustomFields },
        },
      });
      toast({ body: 'Widget settings saved' });
      setWidgetChannel(null);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save widget settings', type: 'error' });
    } finally {
      setWidgetSaving(false);
    }
  };

  const widgetEmbedSnippet = widgetEmbedSnippetFor(
    widgetChannel ? String((widgetChannel.platformMetadata as Record<string, unknown> | null)?.widgetKey ?? '') : '',
  );

  const copyWidgetEmbed = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(widgetEmbedSnippet);
      } else {
        const ta = document.createElement('textarea');
        ta.value = widgetEmbedSnippet;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      toast({ body: 'Embed script copied to clipboard' });
    } catch {
      toast({ body: 'Could not copy automatically — select the code and copy it', type: 'error' });
    }
  };

  const renderWidgetPreview = (testId: string) => (
    <div className="ccx-widget-editor__preview">
      <span className="ccx-templates__field-label">Live preview (click the bubble)</span>
      <iframe
        title="Widget preview"
        data-testid={testId}
        className="ccx-widget-preview-frame"
        srcDoc={widgetPreviewDoc({
          color: widgetColor,
          title: widgetTitle,
          greeting: widgetGreeting,
          position: widgetPosition,
          logoVariant: widgetLogoVariant,
          preChatEnabled: widgetPreEnabled,
          fields: widgetFields,
          customFields: widgetCustomFields,
        })}
      />
      <p className="ccx-widget-editor__hint">
        This is the real widget in click mode — click the chat bubble to preview the open chat, pre-chat form and branding.
      </p>
    </div>
  );

  const rename = async () => {
    if (!renaming) return;
    try {
      const base = (renaming.name || '').split(' (')[0];
      const suffix = renameValue.trim();
      const composed = suffix ? `${base} (${suffix})` : base;
      await api.updateChannel(renaming.id, { name: composed, credentials: Object.keys(renameCreds).length ? renameCreds : undefined });
      toast({ body: 'Channel updated' });
      setRenaming(null);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Update failed', type: 'error' });
    }
  };

  const reauthenticate = async (channel: Channel) => {
    try {
      await api.reconnectChannel(channel.id);
      toast({ body: `${channel.name} re-authenticated` });
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Re-authenticate failed', type: 'error' });
    }
  };

  const destroy = async () => {
    if (!deleting) return;
    try {
      await api.deleteChannel(deleting.id);
      toast({ body: `${deleting.name} deleted` });
      setDeleting(null);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Delete failed', type: 'error' });
      setDeleting(null);
    }
  };


  const loadEmbeddedConfig = useCallback(async (): Promise<EmbeddedConfig> => {
    try {
      const cfg = await api.whatsappEmbeddedConfig();
      setEmbeddedCfg(cfg);
      return cfg;
    } catch {
      const fallback: EmbeddedConfig = { configured: false };
      setEmbeddedCfg(fallback);
      return fallback;
    }
  }, []);

  /** Live service config (AllPost is_service_active.* parity): OAuth tiles
   *  only render when their backend is configured; otherwise an unconfigured
   *  notice shows instead of dead tiles. */
  const [serviceCfg, setServiceCfg] = useState<{
    meta: boolean | null; gmail: boolean | null; whatsapp: boolean | null;
    x: boolean | null; tiktok: boolean | null; instagramStandalone: boolean | null;
  }>({ meta: null, gmail: null, whatsapp: null, x: null, tiktok: null, instagramStandalone: null });

  const tiles: DisplayTile[] = useMemo(() => {
    const byId = new Map(platforms.map((p) => [p.id, p]));
    const out: DisplayTile[] = [];
    const email = byId.get('email');
    if (email) {
      // One tile per provider: OAuth tiles use the provider's own glyph
      // (no shared Gmail `G`). Custom IMAP uses the neutral envelope.
      if (serviceCfg.gmail !== false) {
        out.push({
          syntheticId: 'gmail', backendId: 'email', name: 'Google Workspace',
          description: 'Gmail via Google — one click, no passwords.',
          fields: [], oauthKind: 'gmail', oauthLabel: 'Google',
          iconId: 'gmail',
        });
      }
      out.push({
        syntheticId: 'outlook', backendId: 'email', name: 'Outlook / Microsoft 365',
        description: 'Microsoft 365 mailboxes — OAuth (configure in Services).',
        fields: [], iconId: 'outlook',
      });
      out.push({
        syntheticId: 'zoho', backendId: 'email', name: 'Zoho Mail',
        description: 'Zoho mailboxes — app password or OAuth.',
        fields: [], iconId: 'zoho',
      });
      out.push({
        syntheticId: 'email_custom', backendId: 'email', name: 'Other email (IMAP/SMTP)',
        description: 'Any other mailbox via IMAP/SMTP — manual credentials.',
        fields: email.fields ?? [], iconId: 'email',
      });
    }
    const wa = byId.get('whatsapp');
    // WhatsApp is always listed in Add channel — even before Embedded Signup
    // is configured — so it appears in the supported channels list. Choosing
    // it without config opens an honest setup note instead of failing silently.
    if (wa) {
      out.push({
        syntheticId: 'whatsapp', backendId: 'whatsapp', name: 'WhatsApp',
        description: 'WhatsApp Business via Embedded Signup — one click.',
        fields: [], oauthKind: 'meta', oauthLabel: 'WhatsApp',
      });
    }
    // Phone / Voice: business numbers, live calls, recordings and QA live on
    // the dedicated Phone & QA workspace. Listed here so Add channel exposes
    // telephony alongside messaging channels.
    out.push({
      syntheticId: 'phone', backendId: 'voice', name: 'Phone / Voice',
      description: 'Business phone numbers, live inbound/outbound calls, recordings, transcripts and QA.',
      fields: [], iconId: 'voice',
    });
    // Instagram has two official Meta API setups — offer both as separate
    // tiles: via a linked Facebook Page (Meta OAuth) and standalone Instagram
    // Login (no Facebook Page required). Both create platform 'instagram'
    // channels and are distinguished by credentials/metadata.
    const ig = byId.get('instagram');
    if (ig) {
      out.push({
        syntheticId: 'instagram', backendId: 'instagram', name: 'Instagram (via Facebook)',
        description: 'Instagram DMs + comments through a linked Facebook Page — one click.',
        fields: [], oauthKind: 'meta', oauthLabel: 'Instagram', iconId: 'instagram',
      });
      if (serviceCfg.instagramStandalone === true) {
        out.push({
          syntheticId: 'instagram_standalone', backendId: 'instagram', name: 'Instagram (standalone)',
          description: 'Instagram professional account via Instagram Login — no Facebook Page needed.',
          fields: [], oauthKind: 'instagram', oauthLabel: 'Instagram', iconId: 'instagram',
        });
      }
    }
    // Add Account lists only platforms with a working messaging inbox in
    // ConvoCX (send + receive adapters). Publishing-only networks from the
    // shared catalogue (Facebook Group, Threads, YouTube, Pinterest,
    // Mastodon, LinkedIn posting, SMS/Voice without adapters) stay in
    // AllPost — they are not message channels here.
    const MESSAGING_PLATFORM_IDS = new Set(['facebook', 'instagram', 'twitter', 'tiktok', 'telegram', 'website']);
    for (const p of platforms) {
      if (p.id === 'email' || p.id === 'whatsapp' || p.id === 'instagram') continue;
      if (!MESSAGING_PLATFORM_IDS.has(p.id)) continue;
      const kind = OAUTH_KINDS[p.id];
      out.push({
        syntheticId: p.id, backendId: p.id, name: p.name,
        description: p.description, fields: p.fields ?? [],
        ...(kind ? { oauthKind: kind.kind, oauthLabel: kind.label } : {}),
      });
    }
    return out;
  }, [platforms, serviceCfg.gmail, serviceCfg.instagramStandalone]);

  /** Tile click: OAuth tiles (facebook/instagram/gmail) AND WhatsApp
   *  launch immediately — single step, no intermediate dialog. WhatsApp uses
   *  Embedded Signup directly (the tile click is the user gesture, so the FB
   *  SDK popup is allowed). Manual tiles open the credential form directly. */
  const pickTile = (t: DisplayTile) => {
    // Phone / Voice has its own management surface (numbers + webhooks + QA).
    if (t.syntheticId === 'phone') {
      setConnectOpen(false);
      setSelectedTile(null);
      setSelectedPlatform(null);
      window.location.hash = '#/phone';
      return;
    }
    // Website channels are configured BEFORE they are saved: the widget
    // settings dialog doubles as the create form for a new website channel.
    if (t.backendId === 'website') {
      setWidgetCreateName(t.name || 'Website');
      setWidgetTitle('');
      setWidgetGreeting('Hi there! How can we help?');
      setWidgetColor('#1db954');
      setWidgetPreEnabled(true);
      setWidgetPosition('right');
      setWidgetLogoVariant('default');
      setWidgetCustomFields([]);
      setWidgetAiEnabled(false);
      setWidgetAiKnowledgeBase(true);
      setWidgetAiCustomerRecords(true);
      setWidgetFields([
        { key: 'name', label: 'Your name', required: false },
        { key: 'email', label: 'Email address', required: true },
        { key: 'phone', label: 'Phone (optional)', required: false },
      ]);
      setWidgetCreateOpen(true);
      return;
    }
    if (t.syntheticId === 'whatsapp') {
      // Single step: pre-open the popup window INSIDE the click handler
      // (popup blockers reject window.open after an await fetch), then
      // fetch live config and navigate the blank window to onboarding.
      const preopened = window.open('', 'whatsapp_embedded_signup', 'width=980,height=760');
      setOauthBusy(true);
      void loadEmbeddedConfig()
        .then((cfg) => {
          if (!cfg.configured || !cfg.appId) {
            try { if (preopened && !preopened.closed) preopened.close(); } catch { /* noop */ }
            setSelectedTile(t);
            setSelectedPlatform(platforms.find((p) => p.id === t.backendId) ?? null);
            setOauthReady({ status: 'unavailable', note: 'WhatsApp Embedded Signup is not configured on this workspace yet.' });
            setConnectOpen(true);
            return;
          }
          launchWhatsAppSignup(cfg, false, preopened);
        })
        .catch(() => {
          try { if (preopened && !preopened.closed) preopened.close(); } catch { /* noop */ }
          setSelectedTile(t);
          setSelectedPlatform(platforms.find((p) => p.id === t.backendId) ?? null);
          setOauthReady({ status: 'unavailable' });
          setConnectOpen(true);
        })
        .finally(() => setOauthBusy(false));
      return;
    }
    const kind = OAUTH_KINDS[t.syntheticId];
    if (kind) {
      // DIRECT LAUNCH — one click, straight to the provider. The popup is
      // pre-opened inside the click handler (popup blockers require the
      // gesture), then navigated to the authorize URL from a SINGLE request:
      // no status pre-check round-trip, and the connect dialog does not switch
      // to a "connecting" view behind the popup. The authorize endpoint itself
      // 503s honestly when the provider app isn't configured; only then do we
      // fall back to the explanatory dialog (with a retry Connect button).
      const preopened = window.open('', `${kind.kind}_oauth`, 'width=980,height=760');
      setOauthBusy(true);
      void (async () => {
        try {
          const { url } = await api.oauthAuthorize(kind.kind, t.backendId);
          if (preopened && !preopened.closed) {
            preopened.location.href = url;
            setConnectOpen(false);
            // Refresh the grid when the OAuth popup is closed (connect finished).
            const watcher = setInterval(() => {
              if (preopened.closed) {
                clearInterval(watcher);
                void load();
              }
            }, 600);
          } else {
            window.location.href = url;
          }
        } catch (err: unknown) {
          try { if (preopened && !preopened.closed) preopened.close(); } catch { /* noop */ }
          setSelectedTile(t);
          setSelectedPlatform(platforms.find((p) => p.id === t.backendId) ?? null);
          setCredentials({});
          setOauthReady({
            status: 'unavailable',
            note: err instanceof Error ? err.message : `Could not start ${kind.label} connect`,
          });
          setConnectOpen(true);
        } finally {
          setOauthBusy(false);
        }
      })();
      return;
    }
    setSelectedTile(t);
    setSelectedPlatform(platforms.find((p) => p.id === t.backendId) ?? null);
    setCredentials({});
    setOauthReady({ status: 'unchecked' });
    setConnectOpen(true);
  };

  const startOAuthTile = async (t: DisplayTile) => {
    const kind = OAUTH_KINDS[t.syntheticId];
    if (!kind) return;
    setOauthBusy(true);
    try {
      const { url } = await api.oauthAuthorize(kind.kind, t.backendId);
      window.location.href = url;
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : `Could not start ${kind.label} connect`, type: 'error' });
      // Authorize failed: show the dialog so the user is not stranded.
      setConnectOpen(true);
    } finally {
      setOauthBusy(false);
    }
  };

  /** Launch Meta's Embedded Signup widget through the FB SDK. */
  const launchWhatsAppSignup = useCallback((cfg: EmbeddedConfig, voice: boolean, preopened?: Window | null) => {
    if (!cfg.appId) return;
    window.location.hash = '#/channels';
    // Meta-hosted Embedded Signup (one click, no SDK): open the hosted
    // onboarding page; it postMessages the session (sessionInfoVersion 3)
    // back to the opener with waba_id + phone_number_id.
    if (!cfg.onboardUrl) {
      toast({ body: 'WhatsApp onboarding URL is not configured (WHATSAPP_CONFIG_ID missing on the server).', type: 'error' });
      return;
    }
    setEmbeddedBusy(true);
    // Prefer the synchronously pre-opened blank window (opened inside the
    // click handler before any await, so popup blockers allow it).
    let popup: Window | null = null;
    if (preopened && !preopened.closed) {
      popup = preopened;
      try { popup.location.href = cfg.onboardUrl; } catch { /* cross-origin nav still allowed for location.href */ }
    } else {
      popup = window.open(cfg.onboardUrl, 'whatsapp_embedded_signup', 'width=980,height=760');
    }
    if (!popup) {
      toast({ body: 'Popup blocked — allow popups for this site, or finish connecting manually below.', type: 'error' });
      setEmbeddedBusy(false);
      setWaPhoneId('');
      setWaManualOpen(true);
      return;
    }
    let settled = false;
    const pollHolder: { timer?: ReturnType<typeof setInterval> } = {};
    const onMessage = (ev: MessageEvent) => {
      if (!ev.origin.includes('facebook.com')) return;
      const data = ev.data as { event?: string; waba_id?: string; phone_number_id?: string; error?: unknown } | undefined;
      if (!data || data.event !== 'WA_EMBEDDED_SIGNUP') return;
      settled = true;
      if (pollHolder.timer) clearInterval(pollHolder.timer);
      window.removeEventListener('message', onMessage);
      if (!data.waba_id && !data.phone_number_id) {
        toast({ body: 'WhatsApp signup did not return its session — finish manually below.', type: 'error' });
        setEmbeddedBusy(false);
        setWaPhoneId('');
        setWaManualOpen(true);
        return;
      }
      void api
        .whatsappEmbeddedConnect({
          wabaId: data.waba_id ?? '',
          phoneNumberId: data.phone_number_id,
          channelName: 'WhatsApp',
          voice,
        })
        .then(() => {
          toast({ body: 'WhatsApp channel connected' });
          void load();
        })
        .catch((err: unknown) => {
          toast({ body: err instanceof Error ? err.message : 'WhatsApp connect failed', type: 'error' });
        })
        .finally(() => setEmbeddedBusy(false));
    };
    window.addEventListener('message', onMessage);
    // User closed the popup without finishing: release the busy state and
    // offer the manual finish (only when no session was received).
    pollHolder.timer = setInterval(() => {
      if (popup?.closed && !settled) {
        if (pollHolder.timer) clearInterval(pollHolder.timer);
        window.removeEventListener('message', onMessage);
        setEmbeddedBusy(false);
        // Session missed (popup finished outside our window): offer the
        // manual finish — paste just the Phone number ID from WhatsApp
        // Manager → API Setup; the backend resolves the WABA + token.
        setWaPhoneId('');
        setWaManualOpen(true);
      }
    }, 1000);
  }, [load, toast]);

  const startWhatsAppEmbedded = async (voice: boolean) => {
    setEmbeddedBusy(true);
    const preopened = window.open('', 'whatsapp_embedded_signup', 'width=980,height=760');
    try {
      // Always fetch live config — the state closure is stale on first click
      // (that staleness was the old two-step bug: first click only warmed the
      // cache, second click launched).
      let cfg = embeddedCfg;
      try {
        cfg = await api.whatsappEmbeddedConfig();
        setEmbeddedCfg(cfg);
      } catch {
        cfg = embeddedCfg;
      }
      if (!cfg?.configured || !cfg?.appId) {
        toast({ body: 'WhatsApp Embedded Signup is not configured on the server yet — ask an admin to configure the Meta app.', type: 'error' });
        return;
      }
      launchWhatsAppSignup(cfg, voice, preopened);
    } finally {
      setEmbeddedBusy(false);
    }
  };

  const closeConnect = () => {
    setConnectOpen(false);
    setSelectedPlatform(null);
    setSelectedTile(null);
    setCredentials({});
    setOauthReady({ status: 'unchecked' });
  };

  return (
    <div className="ccx-channels ccx-page">
      <div className="ccx-page__header" data-testid="channels-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Social Accounts</h1>
          <p className="ccx-page__desc">Connect a social account you&apos;d like to manage.</p>
        </div>
        <div className="ccx-page__actions">
          <Button
            label="Add account"
            icon={<PlusIcon />}
            variant="primary"
            onClick={() => {
              setConnectOpen(true);
              setSelectedPlatform(null);
              setSelectedTile(null);
              setCredentials({});
              setOauthReady({ status: 'unchecked' });
            }}
            data-testid="channels-connect"
          />
        </div>
      </div>
      <div className="ccx-channels__toolbar">
        <div className="ccx-channels__toolbar-end">
          <div className="ccx-channels__search">
            <SearchIcon />
            <input
              placeholder="Search accounts"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="channels-search"
            />
          </div>
          <div style={{ position: 'relative' }}>
              <Button
                label="Filters"
                size="sm"
                variant={activeFilterCount ? 'primary' : 'ghost'}
                icon={<FunnelIcon />}
                className="ccx-channels__filter-btn"
                onClick={() => setFiltersOpen((v) => !v)}
                data-testid="channels-filters"
              />
              {activeFilterCount > 0 && <span className="ccx-channels__filter-count">{activeFilterCount}</span>}
              {filtersOpen && (
                <div className="ccx-channels__filters-panel" data-testid="channels-filters-panel">
                  <div className="ccx-channels__filters-head">
                    <span>Filters</span>
                    <button
                      type="button"
                      onClick={() => { setFilterPlatform(null); setFilterGroup('all'); setNeedsReauthOnly(false); }}
                      data-testid="channels-filter-clear"
                    >
                      Clear filter
                    </button>
                  </div>
                  <div className="ccx-channels__filters-section">
                    <span className="ccx-channels__filters-label">Account groups</span>
                    <button type="button" className={filterGroup === 'all' ? 'is-active' : ''} onClick={() => setFilterGroup('all')} data-testid="channels-group-all">
                      All <span>{channels.length}</span>
                    </button>
                    <button type="button" className={filterGroup === 'none' ? 'is-active' : ''} onClick={() => setFilterGroup('none')} data-testid="channels-group-none">
                      No group <span>{groups.find(([g]) => g === '')?.[1] ?? 0}</span>
                    </button>
                    {groups.filter(([g]) => g !== '').map(([g, n]) => (
                      <button type="button" key={g} className={filterGroup === g ? 'is-active' : ''} onClick={() => setFilterGroup(g)} data-testid={`channels-group-${g}`}>
                        {g} <span>{n}</span>
                      </button>
                    ))}
                  </div>
                  <div className="ccx-channels__filters-section">
                    <span className="ccx-channels__filters-label">Platforms</span>
                    {platformCounts.map(([pid, n]) => {
                      const name = platforms.find((p) => p.id === pid)?.name ?? pid;
                      return (
                        <button
                          type="button"
                          key={pid}
                          className={filterPlatform === pid ? 'is-active' : ''}
                          onClick={() => setFilterPlatform(filterPlatform === pid ? null : pid)}
                          data-testid={`channels-filter-${pid}`}
                        >
                          {name} <span>{n}</span>
                        </button>
                      );
                    })}
                  </div>
                  <label className="ccx-channels__filters-reauth" data-testid="channels-filter-reauth">
                    <span>Needs re-authentication{reauthCount > 0 ? ` ${reauthCount}` : ''}</span>
                    <input type="checkbox" checked={needsReauthOnly} onChange={(e) => setNeedsReauthOnly(e.target.checked)} />
                  </label>
                </div>
              )}
            </div>
        </div>
      </div>

      {loading ? (
        <div className="ccx-channels__state" data-testid="channels-loading">Loading accounts…</div>
      ) : visible.length === 0 && (!bundleHost || borrowed.status !== 'ready') ? (
        <div className="ccx-channels__state" data-testid="channels-empty">
          No accounts connected yet — connect your first channel.
        </div>
      ) : (
        <div className="ccx-channels__grid" data-testid="channels-grid">
          {visible.map((channel) => (
            <div className="ccx-channels__card" key={channel.id} data-testid="channels-card">
              {/* AllPost parity: card kebab top-right (⋮), profile avatar with
                  provider badge bottom-right, name + provider chip underneath. */}
              <div className="ccx-channels__card-menu" data-testid={`channels-card-menu-${channel.id}`}>
                <DropdownMenu
                  menuWidth={230}
                  placement="end"
                  button={{
                    label: `Actions for ${channel.name}`,
                    isIconOnly: true,
                    variant: 'ghost',
                    icon: <DotsIcon />,
                  }}
                >
                  <DropdownMenuItem
                    label="Re-authenticate"
                    icon={<RefreshIcon />}
                    onClick={() => void reauthenticate(channel)}
                  />
                  {channel.platform === 'website' && (
                    <DropdownMenuItem
                      label="Widget settings"
                      icon={<PencilIcon />}
                      onClick={() => openWidgetSettings(channel)}
                    />
                  )}
                  <DropdownMenuItem
                    label="Edit suffix"
                    icon={<PencilIcon />}
                    onClick={() => {
                      setRenaming(channel);
                      const m = /\(([^)]+)\)\s*$/.exec(channel.name || '');
                      setRenameValue(m ? m[1] : '');
                      setRenameCreds({});
                    }}
                  />
                  <DropdownMenuItem
                    label="Delete"
                    variant="destructive"
                    icon={<TrashIcon />}
                    onClick={() => setDeleting(channel)}
                  />
                </DropdownMenu>
              </div>
              <div className="ccx-channels__avatar-wrap">
                <span
                  className="ccx-channels__avatar"
                  style={{ background: platformVar(channel.platform) }}
                  aria-hidden="true"
                >
                  {channel.name.charAt(0).toUpperCase()}
                </span>
                {/* Provider glyph badge (AllPost Account.vue: icon chip on the
                    avatar corner), not a platform initial. */}
                <span
                  className="ccx-channels__badge ccx-channels__badge--provider"
                  style={{ color: platformIcon(channel.platform).color }}
                  aria-hidden="true"
                >
                  {platformIcon(channel.platform).icon}
                </span>
                {channel.connectionStatus !== 'connected' && (
                  <span
                    className="ccx-channels__unauth"
                    title="Unauthorized — re-authenticate your account"
                    data-testid="channels-card-unauth"
                    aria-label="Unauthorized"
                  />
                )}
              </div>
              <div className="ccx-channels__name" title={channel.name}>{channel.name}</div>
              {channel.platform === 'website' && (
                <Button
                  label="Widget setup"
                  variant="ghost"
                  size="sm"
                  className="ccx-channels__widget-btn"
                  onClick={(e) => { e.stopPropagation(); openWidgetSettings(channel); }}
                  data-testid={`channels-widget-settings-${channel.id}`}
                />
              )}
              {channel.platform === 'instagram' && (
                <div className="ccx-channels__chip" data-testid={`channels-connection-method-${channel.id}`}>
                  {channel.platformMetadata?.connectionMethod === 'instagram_login'
                    ? 'Standalone (Instagram Login)'
                    : 'Via Facebook Page'}
                </div>
              )}
              <div className="ccx-channels__added">
                Added {channel.createdAt ? new Date(channel.createdAt).toLocaleDateString() : 'recently'}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* B-2 borrow: Connected via AllPost — bundle host only. */}
      {bundleHost && (
      <div className="ccx-borrow" data-testid="borrow-section">
        <div className="ccx-borrow__head">
          <h2 className="ccx-borrow__title">Connected via AllPost</h2>
          {borrowed.status === 'ready' && borrowed.accounts.length > 0 && (
            <Button
              label="Refresh"
              variant="ghost"
              size="sm"
              onClick={() => void loadBorrowed()}
            />
          )}
        </div>
        <p className="ccx-borrow__sub">
          Borrow the social accounts already connected in AllPost — no second login, no second token handoff.
        </p>
        {borrowed.status === 'loading' && (
          <div className="ccx-channels__state" data-testid="borrow-loading">Checking AllPost accounts…</div>
        )}
        {borrowed.status === 'unlinked' && (
          <div className="ccx-channels__state" data-testid="borrow-unlinked">
            Link AllPost SSO first — then its connected accounts appear here for one-click borrowing.{' '}
            <a href="https://app.allpost.co/in/accounts" target="_blank" rel="noreferrer">Manage in AllPost</a>
          </div>
        )}
        {borrowed.status === 'error' && (
          <div className="ccx-channels__state ccx-channels__state--error" data-testid="borrow-error">
            {borrowed.message}
          </div>
        )}
        {borrowed.status === 'ready' && borrowed.accounts.length === 0 && (
          <div className="ccx-channels__state" data-testid="borrow-empty">
            No borrowable accounts yet. <a href="https://app.allpost.co/in/accounts" target="_blank" rel="noreferrer">Connect one in AllPost</a>, then refresh.
          </div>
        )}
        {borrowed.status === 'ready' && borrowed.accounts.length > 0 && (
          <div className="ccx-channels__grid" data-testid="borrow-grid">
            {borrowed.accounts.map((a) => (
              <div className="ccx-channels__card" key={a.uuid} data-testid={`borrow-row-${a.uuid}`}>
                <div className="ccx-channels__avatar-wrap">
                  {a.avatarUrl ? (
                    <img src={a.avatarUrl} alt="" className="ccx-channels__avatar-img" width={56} height={56} />
                  ) : (
                    <span className="ccx-channels__avatar" style={{ background: platformVar(a.provider) }} aria-hidden="true">
                      {(a.name || '?').slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span
                    className="ccx-channels__badge ccx-channels__badge--provider"
                    style={{ color: platformIcon(a.provider).color }}
                    aria-hidden="true"
                  >
                    {platformIcon(a.provider).icon}
                  </span>
                </div>
                <div className="ccx-channels__name" title={a.name}>{a.name}</div>
                <div className="ccx-channels__chip">
                  {a.provider === 'facebook_page' ? 'Facebook Page'
                    : a.provider === 'instagram' ? 'Instagram'
                    : a.provider}
                </div>
                {a.username && <div className="ccx-channels__sub">@{a.username}</div>}
                {!a.authorized && (
                  <div className="ccx-channels__status" data-testid={`borrow-reauth-${a.uuid}`}>
                    Needs re-auth in AllPost
                  </div>
                )}
                {a.inboxCapable === false && (
                  <div className="ccx-channels__status" data-testid={`borrow-nocap-${a.uuid}`}>
                    No inbox for {a.provider} yet{a.capabilityNote ? ` — ${a.capabilityNote}` : ''}. Manage in AllPost.
                  </div>
                )}
                {a.inboxCapable !== false && a.adminEnabled === false && (
                  <div className="ccx-channels__status" data-testid={`borrow-disabled-${a.uuid}`}>
                    Disabled by admin in Services — ask them to enable {a.platform}.
                  </div>
                )}
                <div className="ccx-borrow__actions">
                  <Button
                    label={linkingUuid === a.uuid ? 'Linking…' : 'Use in inbox'}
                    variant="primary"
                    size="sm"
                    width="fill"
                    isDisabled={linkingUuid !== null || a.borrowable === false}
                    onClick={() => void linkBorrowed(a)}
                    data-testid={`borrow-link-${a.uuid}`}
                  />
                  <a className="ccx-borrow__manage" href={a.manageUrl} target="_blank" rel="noreferrer">Manage in AllPost</a>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      )}

      {/* Connect flow (AllPost AddAccount modal parity): one modal lists
          only configured providers; unconfigured backends collapse into a
          single notice instead of dead tiles. */}
      <Dialog
        isOpen={connectOpen}
        onOpenChange={(open) => { setConnectOpen(open); if (!open) closeConnect(); }}
        data-testid="channels-connect-dialog"
      >
        <Layout
          header={<DialogHeader title={selectedTile ? `Connect ${selectedTile.name}` : 'Add account'} onOpenChange={() => closeConnect()} />}
          content={
            <LayoutContent><div className="ccx-channels__dialog-body">
          {!selectedTile ? (
            <>
            {(serviceCfg.meta === false || serviceCfg.gmail === false || serviceCfg.whatsapp === false) && (
              <p className="ccx-channels__cred-desc" data-testid="channels-unconfigured-notice">
                Some one-click providers aren&apos;t configured on this workspace yet — their tiles stay visible and show setup guidance when opened. Ask an admin to configure them in Services.
              </p>
            )}
            <div className="ccx-channels__platform-grid" data-testid="channels-platform-grid">
              {tiles.map((tile) => (
                <button
                  key={tile.syntheticId}
                  type="button"
                  className="ccx-channels__platform-tile"
                  onClick={() => {
                    pickTile(tile);
                  }}
                  data-testid={`channels-platform-${tile.syntheticId}`}
                  title={tile.description ?? tile.name}
                >
                  <span
                    className="ccx-channels__platform-logo"
                    style={{ color: platformIcon(tile.iconId ?? tile.backendId).color }}
                    aria-hidden="true"
                  >
                    {platformIcon(tile.iconId ?? tile.backendId).icon}
                  </span>
                  <span className="ccx-channels__platform-name">{tile.name}</span>
                </button>
              ))}
            </div>
            </>
          ) : (
            <form
              className="ccx-channels__cred-form"
              onSubmit={(e) => {
                e.preventDefault();
                void connect();
              }}
            >
              {selectedTile.description && (
                <p className="ccx-channels__cred-desc">{selectedTile.description}</p>
              )}
              {selectedTile.syntheticId === 'whatsapp' && (
                <div className="ccx-channels__wa" data-testid="channels-wa-embedded">
                  <p className="ccx-channels__cred-desc">
                    {oauthReady.status === 'unavailable'
                      ? <>WhatsApp Embedded Signup isn&apos;t configured on this workspace yet{oauthReady.note ? ` — ${oauthReady.note}` : ''}. Ask an admin to configure the Meta app.</>
                      : <>{embeddedBusy ? 'Opening WhatsApp signup…' : <>Opening WhatsApp signup… If nothing opens, <button type="button" className="ccx-login__link" onClick={() => void startWhatsAppEmbedded(false)} data-testid="channels-wa-signup" disabled={embeddedBusy}>click here to retry</button>.</>}</>}
                  </p>
                  <div className="ccx-channels__cred-actions">
                    <Button label="Back" variant="ghost" onClick={() => closeConnect()} />
                  </div>
                </div>
              )}
              {OAUTH_KINDS[selectedTile.syntheticId] && selectedTile.syntheticId !== 'whatsapp' && oauthReady.status === 'checking' && (
                <p className="ccx-channels__cred-desc">Opening {OAUTH_KINDS[selectedTile.syntheticId].label}…</p>
              )}
              {OAUTH_KINDS[selectedTile.syntheticId] && selectedTile.syntheticId !== 'whatsapp' && oauthReady.status === 'unavailable' && (
                <>
                  <p className="ccx-channels__cred-desc" data-testid={`channels-oauth-unavailable-${selectedTile.syntheticId}`}>
                    One-click {OAUTH_KINDS[selectedTile.syntheticId].label} connect isn&apos;t set up on this
                    workspace yet{oauthReady.note ? ` — ${oauthReady.note}` : ''}. Ask an admin to configure
                    the provider app in Services, or try again below.
                  </p>
                  <div className="ccx-channels__cred-actions">
                    <Button label={`Connect ${OAUTH_KINDS[selectedTile.syntheticId].label}`} variant="primary" size="sm" isDisabled={oauthBusy} onClick={() => void startOAuthTile(selectedTile)} data-testid="channels-oauth-retry" />
                  </div>
                </>
              )}
              {OAUTH_KINDS[selectedTile.syntheticId] && selectedTile.syntheticId !== 'whatsapp' && oauthReady.status !== 'checking' && (
                <div className="ccx-channels__cred-actions">
                  <Button label="Back" variant="ghost" onClick={() => closeConnect()} />
                  {oauthBusy && <p className="ccx-channels__cred-desc">Opening provider…</p>}
                </div>
              )}
              {!OAUTH_ONLY_TILES.has(selectedTile.syntheticId) && (
                <>
                  {(selectedPlatform?.fields ?? []).map((field) => (
                    <TextInput
                      key={field.key}
                      label={field.label + (field.required ? ' *' : '')}
                      type={field.type === 'number' ? 'text' : (field.type as 'text' | 'email' | 'password')}
                      autoComplete={field.type === 'password' ? 'new-password' : 'off'}
                      placeholder={field.placeholder}
                      value={credentials[field.key] ?? ''}
                      onChange={(v) => setCredentials((prev) => ({ ...prev, [field.key]: v }))}
                      data-testid={`channels-field-${field.key}`}
                    />
                  ))}
                  <div className="ccx-channels__cred-actions">
                    <Button label="Back" variant="ghost" onClick={() => closeConnect()} />
                    <Button label="Connect" variant="primary" isDisabled={saving} onClick={() => void connect()} data-testid="channels-connect-submit" />
                  </div>
                </>
              )}
            </form>
          )}
            </div></LayoutContent>
          }
        />
      </Dialog>


      {/* Rename */}
      <Dialog
        isOpen={waManualOpen}
        onOpenChange={(o) => !o && setWaManualOpen(false)}
      >
        <DialogHeader title="Finish connecting WhatsApp" onOpenChange={() => setWaManualOpen(false)} />
        <div className="ccx-channels__form">
          <p className="ccx-contact__hint">
            The signup popup closed without sending its session. Open
            <strong> WhatsApp Manager → API Setup</strong>, copy the <strong>Phone number ID</strong> and paste it — the backend resolves the WABA and token automatically.
          </p>
          <label className="ccx-services__label" htmlFor="wa-pnid">Phone number ID</label>
          <input
            id="wa-pnid"
            className="ccx-input"
            value={waPhoneId}
            onChange={(e) => setWaPhoneId(e.target.value)}
            placeholder="e.g. 123456789012345"
            data-testid="wa-manual-pnid"
          />
          <div className="ccx-contact__row">
            <Button
              label="Connect"
              variant="primary"
              size="sm"
              isDisabled={!waPhoneId.trim()}
              onClick={() => {
                setEmbeddedBusy(true);
                void api
                  .whatsappEmbeddedConnect({ wabaId: '', phoneNumberId: waPhoneId.trim(), channelName: 'WhatsApp' })
                  .then(() => {
                    toast({ body: 'WhatsApp channel connected' });
                    setWaManualOpen(false);
                    void load();
                  })
                  .catch((err: unknown) => {
                    toast({ body: err instanceof Error ? err.message : 'WhatsApp connect failed', type: 'error' });
                  })
                  .finally(() => setEmbeddedBusy(false));
              }}
              data-testid="wa-manual-connect"
            />
            <Button label="Cancel" variant="ghost" size="sm" onClick={() => setWaManualOpen(false)} />
          </div>
        </div>
      </Dialog>
      <Dialog isOpen={widgetCreateOpen} onOpenChange={(o) => !o && setWidgetCreateOpen(false)} width={980}>
        <Layout
          header={<DialogHeader title="Configure website widget" onOpenChange={() => setWidgetCreateOpen(false)} />}
          content={
            <LayoutContent>
              <div className="ccx-widget-editor">
                <div className="ccx-widget-editor__fields ccx-templates__editor">
                  <p className="ccx-channels__cred-desc">Configure the chat widget first — saving creates the Website channel with this branding and pre-chat form. You can change everything later from the channel menu.</p>
                  <TextInput label="Channel name" autoComplete="off" value={widgetCreateName} onChange={setWidgetCreateName} data-testid="widget-create-name" />
                  <TextInput label="Chat header title" autoComplete="off" value={widgetTitle} onChange={setWidgetTitle} placeholder="Defaults to channel name" data-testid="widget-create-title" />
                  <TextInput label="Greeting subtitle" autoComplete="off" value={widgetGreeting} onChange={setWidgetGreeting} data-testid="widget-create-greeting" />
                  <label className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Launcher color</span>
                    <span className="ccx-departments__add">
                      <input type="color" value={/^#[0-9a-f]{6}$/i.test(widgetColor) ? widgetColor : '#1db954'} onChange={(e) => setWidgetColor(e.target.value)} data-testid="widget-create-color" />
                      <TextInput label="" autoComplete="off" value={widgetColor} onChange={setWidgetColor} />
                    </span>
                  </label>
                  <div className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Launcher position</span>
                    <div className="ccx-widget-switch" role="group" aria-label="Launcher position" data-testid="widget-create-position-switch">
                      <button type="button" className={`ccx-widget-switch__btn${widgetPosition === 'right' ? ' is-active' : ''}`} aria-pressed={widgetPosition === 'right'} onClick={() => setWidgetPosition('right')} data-testid="widget-create-position-right">Bottom right</button>
                      <button type="button" className={`ccx-widget-switch__btn${widgetPosition === 'left' ? ' is-active' : ''}`} aria-pressed={widgetPosition === 'left'} onClick={() => setWidgetPosition('left')} data-testid="widget-create-position-left">Bottom left</button>
                    </div>
                  </div>
                  <label className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Chat icon (launcher logo style)</span>
                    <select className="ccx-templates__wa-select" value={widgetLogoVariant} onChange={(e) => setWidgetLogoVariant(e.target.value === 'inverted' ? 'inverted' : 'default')} data-testid="widget-create-icon">
                      <option value="default">ConvoCX chat bubble (default)</option>
                      <option value="inverted">ConvoCX chat bubble (inverted — use when your colour matches the logo)</option>
                    </select>
                  </label>
                  <label className="ccx-notifications__pref">
                    <input type="checkbox" checked={widgetAiEnabled} onChange={(e) => setWidgetAiEnabled(e.target.checked)} data-testid="widget-create-ai" />
                    <span className="ccx-notifications__pref-text"><strong>AI responses</strong><span>Automatically answer website chats using your Knowledge Base, Brand Voice and customer records. Requires AI assist plan + credits + an OpenAI key (yours or the admin platform key).</span></span>
                  </label>
                  {widgetAiEnabled && (
                    <>
                      <label className="ccx-notifications__pref">
                        <input type="checkbox" checked={widgetAiKnowledgeBase} onChange={(e) => setWidgetAiKnowledgeBase(e.target.checked)} data-testid="widget-create-ai-kb" />
                        <span className="ccx-notifications__pref-text"><strong>Search knowledge base</strong><span>Ground replies in your workspace help articles.</span></span>
                      </label>
                      <label className="ccx-notifications__pref">
                        <input type="checkbox" checked={widgetAiCustomerRecords} onChange={(e) => setWidgetAiCustomerRecords(e.target.checked)} data-testid="widget-create-ai-records" />
                        <span className="ccx-notifications__pref-text"><strong>Search customer records (PII match)</strong><span>Match the pre-chat email/phone/name to the CRM contact, orders, products and payments from connected apps.</span></span>
                      </label>
                    </>
                  )}
                  <label className="ccx-notifications__pref">
                    <input type="checkbox" checked={widgetPreEnabled} onChange={(e) => setWidgetPreEnabled(e.target.checked)} data-testid="widget-create-prechat" />
                    <span className="ccx-notifications__pref-text"><strong>Pre-chat form</strong><span>Ask for details before the first message.</span></span>
                  </label>
                  {widgetPreEnabled && widgetFields.map((f, idx) => (
                    <label key={f.key} className="ccx-notifications__pref">
                      <input
                        type="checkbox"
                        checked={f.required}
                        onChange={(e) => setWidgetFields((prev) => prev.map((x, i) => (i === idx ? { ...x, required: e.target.checked } : x)))}
                        data-testid={`widget-create-field-${f.key}`}
                      />
                      <span className="ccx-notifications__pref-text"><strong>{f.label} required</strong></span>
                    </label>
                  ))}
                  <div className="ccx-channels__cred-actions">
                    <Button label="Cancel" variant="ghost" onClick={() => setWidgetCreateOpen(false)} />
                    <Button label="Create website channel" variant="primary" isDisabled={widgetSaving || !widgetCreateName.trim()} onClick={() => void (async () => {
                      setWidgetSaving(true);
                      try {
                        const created = await api.createChannel({
                          name: widgetCreateName.trim(),
                          platform: 'website',
                          credentials: {},
                          widgetConfig: {
                            widgetTitle: widgetTitle.trim() || undefined,
                            greeting: widgetGreeting.trim() || undefined,
                            primaryColor: widgetColor,
                            widgetPosition,
                            widgetLogoVariant,
                            ai: { enabled: widgetAiEnabled, knowledgeBase: widgetAiKnowledgeBase, customerRecords: widgetAiCustomerRecords },
                            preChat: { enabled: widgetPreEnabled, fields: widgetFields, customFields: widgetCustomFields },
                          },
                        });
                        toast({ body: 'Website channel created — copy the embed script below to add chat to your site' });
                        setWidgetCreateOpen(false);
                        await load();
                        if (created?.channel) openWidgetSettings(created.channel);
                      } catch (err: unknown) {
                        toast({ body: err instanceof Error ? err.message : 'Could not create website channel', type: 'error' });
                      } finally {
                        setWidgetSaving(false);
                      }
                    })()} data-testid="widget-create-save" />
                  </div>
                </div>
                {renderWidgetPreview('widget-preview-create')}
              </div>
            </LayoutContent>
          }
        />
      </Dialog>
      <Dialog isOpen={widgetChannel != null} onOpenChange={(o) => !o && setWidgetChannel(null)} width={980}>
        <Layout
          header={<DialogHeader title="Website widget settings" onOpenChange={() => setWidgetChannel(null)} />}
          content={
            <LayoutContent>
              <div className="ccx-widget-editor">
                <div className="ccx-widget-editor__fields ccx-templates__editor">
                  <TextInput label="Chat header title" autoComplete="off" value={widgetTitle} onChange={setWidgetTitle} placeholder="Defaults to channel name" data-testid="widget-title-input" />
                  <TextInput label="Greeting subtitle" autoComplete="off" value={widgetGreeting} onChange={setWidgetGreeting} placeholder="We typically reply in minutes" data-testid="widget-greeting-input" />
                  <label className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Launcher color</span>
                    <span className="ccx-departments__add">
                      <input type="color" value={/^#[0-9a-f]{6}$/i.test(widgetColor) ? widgetColor : '#1db954'} onChange={(e) => setWidgetColor(e.target.value)} data-testid="widget-color-input" />
                      <TextInput label="" autoComplete="off" value={widgetColor} onChange={setWidgetColor} data-testid="widget-color-text" />
                    </span>
                  </label>
                  <div className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Launcher position</span>
                    <div className="ccx-widget-switch" role="group" aria-label="Launcher position" data-testid="widget-position-switch">
                      <button type="button" className={`ccx-widget-switch__btn${widgetPosition === 'right' ? ' is-active' : ''}`} aria-pressed={widgetPosition === 'right'} onClick={() => setWidgetPosition('right')} data-testid="widget-position-right">Bottom right</button>
                      <button type="button" className={`ccx-widget-switch__btn${widgetPosition === 'left' ? ' is-active' : ''}`} aria-pressed={widgetPosition === 'left'} onClick={() => setWidgetPosition('left')} data-testid="widget-position-left">Bottom left</button>
                    </div>
                  </div>
                  <label className="ccx-templates__field">
                    <span className="ccx-templates__field-label">Chat icon (launcher logo style)</span>
                    <select className="ccx-templates__wa-select" value={widgetLogoVariant} onChange={(e) => setWidgetLogoVariant(e.target.value === 'inverted' ? 'inverted' : 'default')} data-testid="widget-logo-select">
                      <option value="default">ConvoCX chat bubble (default)</option>
                      <option value="inverted">ConvoCX chat bubble (inverted — use when your colour matches the logo)</option>
                    </select>
                  </label>
                  <label className="ccx-notifications__pref">
                    <input type="checkbox" checked={widgetAiEnabled} onChange={(e) => setWidgetAiEnabled(e.target.checked)} data-testid="widget-ai-enabled" />
                    <span className="ccx-notifications__pref-text"><strong>Use AI responses</strong><span>Automatically answer websites chats with OpenAI using your knowledge base, Brand Voice and customer records (needs AI assist plan/credits + OpenAI key).</span></span>
                  </label>
                  {widgetAiEnabled && (
                    <>
                      <label className="ccx-notifications__pref">
                        <input type="checkbox" checked={widgetAiKnowledgeBase} onChange={(e) => setWidgetAiKnowledgeBase(e.target.checked)} data-testid="widget-ai-kb" />
                        <span className="ccx-notifications__pref-text"><strong>Integrate with knowledge base</strong><span>AI replies use your workspace Knowledge Base articles.</span></span>
                      </label>
                      <label className="ccx-notifications__pref">
                        <input type="checkbox" checked={widgetAiCustomerRecords} onChange={(e) => setWidgetAiCustomerRecords(e.target.checked)} data-testid="widget-ai-records" />
                        <span className="ccx-notifications__pref-text"><strong>Search customer records</strong><span>Uses the pre-chat PII submitted (email/phone/name/custom fields) to match the CRM contact and show orders, products and payments from connected apps in AI answers.</span></span>
                      </label>
                    </>
                  )}
                  <label className="ccx-notifications__pref">
                    <input type="checkbox" checked={widgetPreEnabled} onChange={(e) => setWidgetPreEnabled(e.target.checked)} data-testid="widget-prechat-enabled" />
                    <span className="ccx-notifications__pref-text"><strong>Pre-chat form</strong><span>Ask for details before the first message. Untick to open the chat directly.</span></span>
                  </label>
                  {widgetPreEnabled && (
                    <div className="ccx-templates__editor">
                      <p className="ccx-channels__cred-desc">Custom fields (e.g. your own customer ID, order number) appear in the pre-chat form after the standard fields.</p>
                      {widgetCustomFields.map((f, idx) => (
                        <div key={`${f.key}-${idx}`} className="ccx-departments__add">
                          <TextInput label="" autoComplete="off" value={f.label} onChange={(v) => setWidgetCustomFields((prev) => prev.map((x, i) => (i === idx ? { ...x, label: v } : x)))} placeholder="Field label e.g. Customer ID" data-testid={`widget-custom-label-${idx}`} />
                          <select className="ccx-templates__wa-select" value={f.type} onChange={(e) => setWidgetCustomFields((prev) => prev.map((x, i) => (i === idx ? { ...x, type: e.target.value as typeof x.type } : x)))} data-testid={`widget-custom-type-${idx}`}>
                            <option value="text">Text</option>
                            <option value="email">Email</option>
                            <option value="phone">Phone</option>
                            <option value="number">Number</option>
                          </select>
                          <label className="ccx-notifications__pref">
                            <input type="checkbox" checked={f.required} onChange={(e) => setWidgetCustomFields((prev) => prev.map((x, i) => (i === idx ? { ...x, required: e.target.checked } : x)))} data-testid={`widget-custom-required-${idx}`} />
                            <span className="ccx-notifications__pref-text"><strong>Required</strong></span>
                          </label>
                          <Button label="Remove" variant="ghost" size="sm" onClick={() => setWidgetCustomFields((prev) => prev.filter((_, i) => i !== idx))} data-testid={`widget-custom-remove-${idx}`} />
                        </div>
                      ))}
                      <div className="ccx-channels__cred-actions">
                        <Button label="Add custom field" variant="ghost" size="sm" onClick={() => {
                          const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'field';
                          setWidgetCustomFields((prev) => {
                            let n = prev.length + 1;
                            let key = slug(`customer_field_${n}`);
                            while (prev.some((f) => f.key === key)) { n += 1; key = slug(`customer_field_${n}`); }
                            return [...prev, { key, label: '', type: 'text', required: false }];
                          });
                        }} data-testid="widget-custom-add" />
                      </div>
                      {widgetFields.map((f, idx) => (
                        <label key={f.key} className="ccx-notifications__pref">
                          <input
                            type="checkbox"
                            checked={f.required}
                            onChange={(e) => setWidgetFields((prev) => prev.map((x, i) => (i === idx ? { ...x, required: e.target.checked } : x)))}
                            data-testid={`widget-field-required-${f.key}`}
                          />
                          <span className="ccx-notifications__pref-text"><strong>{f.label} required</strong><span>Visitors must provide {f.key} to start chatting.</span></span>
                        </label>
                      ))}
                    </div>
                  )}
                  <div className="ccx-widget-embed">
                    <div className="ccx-widget-embed__head">
                      <span className="ccx-templates__field-label">Embed script (paste on your website)</span>
                      <Button label="Copy embed script" variant="ghost" size="sm" onClick={() => void copyWidgetEmbed()} data-testid="widget-embed-copy" />
                    </div>
                    <textarea
                      className="ccx-templates__wa-select"
                      readOnly
                      rows={5}
                      value={widgetEmbedSnippet}
                      data-testid="widget-embed-snippet"
                      onFocus={(e) => e.currentTarget.select()}
                    />
                  </div>
                  <div className="ccx-channels__cred-actions">
                    <Button label="Cancel" variant="ghost" onClick={() => setWidgetChannel(null)} />
                    <Button label="Save widget settings" variant="primary" isDisabled={widgetSaving} onClick={() => void saveWidgetSettings()} data-testid="widget-settings-save" />
                  </div>
                </div>
                {renderWidgetPreview('widget-preview')}
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      <Dialog isOpen={renaming != null} onOpenChange={(o) => !o && setRenaming(null)}>
        <Layout
          header={<DialogHeader title="Update channel" onOpenChange={() => setRenaming(null)} />}
          content={
            <LayoutContent>
              <div className="ccx-channels__dialog-body">
                <TextInput label="Channel suffix (shown after the profile name)" autoComplete="off" value={renameValue} onChange={setRenameValue} placeholder="e.g. Support" />
                {renaming && Array.isArray((renaming.platformMetadata as Record<string, unknown> | null)?.grantedScopes) &&
                  ((renaming.platformMetadata as Record<string, unknown>).grantedScopes as string[]).length > 0 && (
                  <p className="ccx-channels__cred-desc" data-testid="channels-granted-scopes">
                    Meta granted: {((renaming.platformMetadata as Record<string, unknown>).grantedScopes as string[]).join(', ')}
                  </p>
                )}
                {renaming && (platforms.find((p) => p.id === renaming.platform)?.fields ?? []).length > 0 && (
                  <div className="ccx-channels__cred-form" style={{ marginTop: 10 }}>
                    <p className="ccx-channels__cred-desc">Leave a field empty to keep its stored value.</p>
                    {(platforms.find((p) => p.id === renaming.platform)?.fields ?? []).map((f) => (
                      <TextInput
                        key={f.key}
                        label={f.label + (f.required ? ' *' : '')}
                        type={f.type === 'number' ? 'text' : (f.type as 'text' | 'email' | 'password')}
                        autoComplete={f.type === 'password' ? 'new-password' : 'off'}
                        placeholder={f.required ? 'unchanged' : ''}
                        value={renameCreds[f.key] ?? ''}
                        onChange={(v) => setRenameCreds((prev) => ({ ...prev, [f.key]: v }))}
                        data-testid={`channels-update-${f.key}`}
                      />
                    ))}
                  </div>
                )}
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setRenaming(null)} />
                  <Button label="Save" variant="primary" onClick={() => void rename()} data-testid="channels-update-save" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>

      {/* Delete confirm (forgiveness rule: never a one-click destructive path) */}
      <Dialog isOpen={deleting != null} onOpenChange={(o) => !o && setDeleting(null)}>
        <Layout
          header={<DialogHeader title={`Delete ${deleting?.name ?? 'channel'}?`} onOpenChange={() => setDeleting(null)} />}
          content={
            <LayoutContent>
              <div className="ccx-channels__dialog-body">
                <p className="ccx-channels__cred-desc">
                  This removes the channel connection. Conversations already imported stay in your inbox.
                </p>
                <div className="ccx-channels__cred-actions">
                  <Button label="Cancel" variant="ghost" onClick={() => setDeleting(null)} />
                  <Button label="Delete" variant="destructive" onClick={() => void destroy()} data-testid="channels-delete-confirm" />
                </div>
              </div>
            </LayoutContent>
          }
        />
      </Dialog>
    </div>
  );
}
