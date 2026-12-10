// ConvoCX unified inbox — Channels page (native multi-channel connect).
// Lists connected channels with live status; connects new ones through the
// backend platform catalog. OAuth-capable platforms (Facebook, Instagram via
// Meta; Email via Gmail) offer one-click connect when the backend app
// credentials are set — otherwise the manual-credential form is the path,
// exactly like AllPost's own connect flow. Kebab menu per card mirrors
// Mixpost's account actions (re-authenticate, rename, copy ID, delete).

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Center,
  Dialog,
  Divider,
  DropdownMenu,
  EmptyState,
  Heading,
  Selector,
  Text,
  TextInput,
  VStack,
} from '@astryxdesign/core';
import { api } from './api';
import type { Channel, ChannelPlatform } from './types';

function KebabIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="12" cy="5" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="12" cy="19" r="1.8" />
    </svg>
  );
}

function XMarkIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <line x1="6" y1="6" x2="18" y2="18" />
      <line x1="18" y1="6" x2="6" y2="18" />
    </svg>
  );
}

function statusTone(status: string): 'success' | 'error' | 'neutral' {
  const s = status.toLowerCase();
  if (s === 'connected') return 'success';
  if (s === 'error' || s === 'failed' || s === 'disconnected') return 'error';
  return 'neutral';
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

/** Backend OAuth mapping for one-click connect (AllPost-style). */
const OAUTH_KINDS: Record<string, { kind: 'meta' | 'gmail'; platform: string; label: string }> = {
  facebook: { kind: 'meta', platform: 'facebook', label: 'Facebook' },
  instagram: { kind: 'meta', platform: 'instagram', label: 'Instagram' },
  email: { kind: 'gmail', platform: 'email', label: 'Google' },
};

interface OAuthState {
  checking: boolean;
  configured: boolean;
  note?: string;
}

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
}

type BorrowedState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'unlinked' }
  | { status: 'error'; message: string }
  | { status: 'ready'; accounts: BorrowedAccount[] };

export function ChannelsPage() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [platforms, setPlatforms] = useState<ChannelPlatform[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [platformId, setPlatformId] = useState('');
  const [name, setName] = useState('');
  const [creds, setCreds] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [oauth, setOauth] = useState<Record<string, OAuthState>>({});
  const [oauthBusy, setOauthBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [oauthNotice, setOauthNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [borrowed, setBorrowed] = useState<BorrowedState>({ status: 'idle' });
  const [linkingUuid, setLinkingUuid] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ch, pf] = await Promise.all([api.listChannels(), api.listPlatforms()]);
      setChannels(ch.channels ?? []);
      setPlatforms(pf.platforms ?? []);
    } catch (err: any) {
      setError(err?.message ?? 'Could not load channels.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // OAuth return state: providers redirect back to #/channels?meta|email=…
    // (hash router tolerates the query). Surface it once, then clean the URL.
    const m = window.location.hash.match(/[#&?](meta|email)=([^&]*)/);
    if (m) {
      const kind = m[1];
      const status = m[2];
      const reasonMatch = window.location.hash.match(/reason=([^&]*)/);
      const reason = reasonMatch ? decodeURIComponent(reasonMatch[1].replace(/\+/g, ' ')) : '';
      if (status === 'connected' || status === 'reconnected') {
        setOauthNotice({ tone: 'success', text: 'Channel connected successfully.' });
      } else if (status === 'denied') {
        setOauthNotice({ tone: 'error', text: `Connect cancelled${reason ? `: ${reason}` : '.'}` });
      } else {
        setOauthNotice({ tone: 'error', text: reason || `${kind} connect failed — please try again.` });
      }
      const cleanHash = window.location.hash.split('?')[0];
      window.history.replaceState(null, '', window.location.pathname + window.location.search + cleanHash);
      void load();
      return;
    }
    // B-2 borrow catalog: fetch lazily on page load so the section below the
    // list is honest about SSO-link state without an extra click. Silent
    // failure keeps the native list usable (a banner explains).
    void (async () => {
      setBorrowed({ status: 'loading' });
      try {
        const res = await api.listAllpostAccounts();
        setBorrowed({ status: 'ready', accounts: res.accounts ?? [] });
      } catch (err: any) {
        const msg = err?.message ?? '';
        if (/403|not linked|ALLPOST_NOT_LINKED/i.test(msg) || err?.status === 403) {
          setBorrowed({ status: 'unlinked' });
        } else {
          setBorrowed({ status: 'error', message: 'Could not reach AllPost — native connect below still works.' });
        }
      }
    })();
  }, [load]);

  const platform = useMemo(() => platforms.find((p) => p.id === platformId) ?? null, [platforms, platformId]);
  const oauthKind = platform ? OAUTH_KINDS[platform.id] : undefined;
  const oauthState = platform ? oauth[platform.id] : undefined;

  const checkOauth = useCallback(async (platformIdValue: string) => {
    const kind = OAUTH_KINDS[platformIdValue];
    if (!kind) return;
    let already = false;
    setOauth((prev) => {
      if (prev[platformIdValue]) {
        already = true;
        return prev;
      }
      return { ...prev, [platformIdValue]: { checking: true, configured: false } };
    });
    if (already) return;
    try {
      const status = await api.oauthStatus(kind.kind);
      setOauth((prev) => ({
        ...prev,
        [platformIdValue]: { checking: false, configured: status.configured, note: status.note },
      }));
    } catch {
      setOauth((prev) => ({ ...prev, [platformIdValue]: { checking: false, configured: false } }));
    }
  }, []);

  const openConnect = () => {
    setEditingId(null);
    setPlatformId('');
    setName('');
    setCreds({});
    setFormError(null);
    setConnectOpen(true);
  };

  const openRename = (channel: Channel) => {
    setEditingId(channel.id);
    setPlatformId(channel.platform);
    setName(channel.name);
    setCreds({});
    setFormError(null);
    setConnectOpen(true);
  };

  const linkBorrowed = async (account: BorrowedAccount) => {
    setLinkingUuid(account.uuid);
    setOauthNotice(null);
    try {
      await api.createAllpostLink({ mixpostAccountUuid: account.uuid, name: account.name });
      await load();
      setBorrowed((prev) => {
        if (prev.status !== 'ready') return prev;
        return { status: 'ready', accounts: prev.accounts.filter((a) => a.uuid !== account.uuid) };
      });
    } catch (err: any) {
      setOauthNotice({ tone: 'error', text: err?.message ?? 'Could not link that account.' });
    } finally {
      setLinkingUuid(null);
    }
  };

  const startOAuth = async (platformIdValue?: string) => {
    const pid = platformIdValue ?? platform?.id;
    const kind = pid ? OAUTH_KINDS[pid] : undefined;
    if (!kind) {
      setFormError('One-click connect is not available for this platform — use the manual form.');
      return;
    }
    setOauthBusy(true);
    setFormError(null);
    try {
      const { url } = await api.oauthAuthorize(kind.kind, kind.platform);
      window.location.href = url;
    } catch (err: any) {
      setFormError(err?.message ?? `Could not start ${kind.label} connect. Use the manual form below.`);
    } finally {
      setOauthBusy(false);
    }
  };

  const create = async () => {
    if (editingId) {
      if (!name.trim()) {
        setFormError('Give the channel a name.');
        return;
      }
      setSaving(true);
      setFormError(null);
      try {
        await api.updateChannel(editingId, { name: name.trim() });
        setConnectOpen(false);
        setEditingId(null);
        await load();
      } catch (err: any) {
        setFormError(err?.message ?? 'Could not rename the channel.');
      } finally {
        setSaving(false);
      }
      return;
    }
    if (!platform) {
      setFormError('Choose a platform first.');
      return;
    }
    if (!name.trim()) {
      setFormError('Give the channel a name.');
      return;
    }
    const credentials: Record<string, unknown> = {};
    for (const f of platform.fields ?? []) {
      const v = (creds[f.key] ?? '').trim();
      if (f.required && !v) {
        setFormError(`${f.label} is required.`);
        return;
      }
      if (v) credentials[f.key] = f.type === 'number' ? Number(v) : v;
    }
    setSaving(true);
    setFormError(null);
    try {
      await api.createChannel({
        name: name.trim(),
        platform: platform.id,
        credentials: Object.keys(credentials).length > 0 ? credentials : undefined,
      });
      setConnectOpen(false);
      await load();
    } catch (err: any) {
      setFormError(err?.message ?? 'Could not connect the channel.');
    } finally {
      setSaving(false);
    }
  };

  const reconnect = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      await api.reconnectChannel(id);
      await load();
    } catch (err: any) {
      setError(err?.message ?? 'Reconnect failed.');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (id: string) => {
    setBusyId(id);
    setError(null);
    setConfirmDeleteId(null);
    try {
      await api.deleteChannel(id);
      await load();
    } catch (err: any) {
      setError(err?.message ?? 'Could not delete the channel.');
    } finally {
      setBusyId(null);
    }
  };

  const copyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
    } catch {
      // clipboard unavailable (permissions, insecure context) — still confirm
    }
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((current) => (current === id ? null : current));
    }, 1500);
  };

  const closeDialog = () => {
    setConnectOpen(false);
    setEditingId(null);
    setFormError(null);
  };

  return (
    <main className="ccx-page" data-testid="channels-page">
      <div className="ccx-page__head">
        <div>
          <h1 className="ccx-page__title">Channels</h1>
          <Text type="supporting" color="secondary">
            Connect WhatsApp, Messenger, Instagram, email, SMS and web chat. One-click OAuth
            appears wherever the backend app is configured — manual credentials always work.
          </Text>
        </div>
        <Button
          label="Connect channel"
          variant="primary"
          size="md"
          onClick={openConnect}
          data-testid="channels-connect-open"
        />
      </div>

      {error && (
        <Text role="alert" style={{ color: 'var(--color-error)' }}>
          {error}{' '}
          <Button label="Retry" variant="ghost" size="sm" onClick={() => void load()} />
        </Text>
      )}

      {oauthNotice && (
        <Text role="status" style={{ color: oauthNotice.tone === 'success' ? 'var(--color-success)' : 'var(--color-error)' }}>
          {oauthNotice.text}
        </Text>
      )}

      {/* B-2 borrow: AllPost connections, one click, no re-auth. */}
      <div className="ccx-borrow" data-testid="borrow-section">
        <div className="ccx-page__head">
          <div>
            <h2 className="ccx-page__subtitle">Connected via AllPost</h2>
            <Text type="supporting" color="secondary">
              Borrow the social accounts already connected in AllPost — no second login, no second
              token handoff. New here? Connect once below.
            </Text>
          </div>
          {borrowed.status === 'ready' && borrowed.accounts.length > 0 && (
            <Button
              label="Refresh AllPost accounts"
              variant="ghost"
              size="sm"
              onClick={() => {
                setBorrowed({ status: 'loading' });
                void api
                  .listAllpostAccounts()
                  .then((res) => setBorrowed({ status: 'ready', accounts: res.accounts ?? [] }))
                  .catch(() => setBorrowed({ status: 'error', message: 'Could not reach AllPost.' }));
              }}
            />
          )}
        </div>

        {borrowed.status === 'loading' && <Text type="supporting">Checking AllPost accounts…</Text>}

        {borrowed.status === 'unlinked' && (
          <Card style={{ width: '100%' }}>
            <Text type="supporting">
              Link AllPost SSO first — then its connected accounts appear here for one-click borrowing.{' '}
              <a href="https://app.allpost.co/in/accounts" target="_blank" rel="noreferrer">
                Manage in AllPost
              </a>
            </Text>
          </Card>
        )}

        {borrowed.status === 'error' && (
          <Text role="alert" style={{ color: 'var(--color-error)' }}>
            {borrowed.message}
          </Text>
        )}

        {borrowed.status === 'ready' && borrowed.accounts.length === 0 && (
          <Text type="supporting">
            No borrowable accounts yet.{' '}
            <a href="https://app.allpost.co/in/accounts" target="_blank" rel="noreferrer">
              Connect one in AllPost
            </a>
            , then refresh.
          </Text>
        )}

        {borrowed.status === 'ready' && borrowed.accounts.length > 0 && (
          <div className="ccx-channel-list" data-testid="borrow-list">
            {borrowed.accounts.map((a) => (
              <Card key={a.uuid} style={{ width: '100%' }} data-testid={`borrow-row-${a.uuid}`}>
                <div className="ccx-channel-row">
                  <div className="ccx-channel-row__main">
                    <div className="ccx-channel-row__title">
                      {a.avatarUrl ? (
                        <img src={a.avatarUrl} alt="" className="ccx-channel-row__avatar" width={28} height={28} />
                      ) : (
                        <span className="ccx-channel-row__avatar ccx-channel-row__avatar--fallback" aria-hidden="true">
                          {(a.name || '?').slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <span className="ccx-channel-row__name">{a.name}</span>
                      <Badge variant="neutral" label={a.provider} />
                      {a.username && <span className="ccx-channel-row__meta">@{a.username}</span>}
                      {!a.authorized && <Badge variant="warning" label="Needs re-auth in AllPost" />}
                    </div>
                    <div className="ccx-channel-row__meta">
                      <span>Connected via AllPost</span>
                      <span>
                        ·{' '}
                        <a href={a.manageUrl} target="_blank" rel="noreferrer">
                          Manage in AllPost
                        </a>
                      </span>
                    </div>
                  </div>
                  <div className="ccx-channel-row__actions">
                    <Button
                      label={linkingUuid === a.uuid ? 'Linking…' : 'Use in inbox'}
                      variant="primary"
                      size="sm"
                      isDisabled={linkingUuid !== null}
                      onClick={() => void linkBorrowed(a)}
                      data-testid={`borrow-link-${a.uuid}`}
                    />
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {loading && <Text type="supporting">Loading channels…</Text>}

      {!loading && !error && channels.length === 0 && (
        <Card style={{ width: '100%' }}>
          <EmptyState
            title="No channels connected"
            description="Connect your first channel to start receiving messages in the inbox."
          />
          <Center style={{ marginTop: 'var(--space-4)' }}>
            <Button
              label="Connect channel"
              variant="primary"
              size="md"
              onClick={openConnect}
              data-testid="channels-connect-empty"
            />
          </Center>
        </Card>
      )}

      {!loading && !error && channels.length > 0 && (
        <div className="ccx-channel-list" data-testid="channels-list">
          {channels.map((c) => {
            const widgetKey =
              c.platform === 'website'
                ? (c.platformMetadata as Record<string, unknown> | null)?.widgetKey
                : null;
            const oauthCapable = !!OAUTH_KINDS[c.platform];
            return (
              <Card key={c.id} style={{ width: '100%' }} data-testid={`channel-row-${c.id}`}>
                <div className="ccx-channel-row">
                  <div className="ccx-channel-row__main">
                    <div className="ccx-channel-row__title">
                      <span className="ccx-channel-row__name">{c.name}</span>
                      <Badge variant="neutral" label={c.platform} />
                      <Badge variant={statusTone(c.connectionStatus)} label={c.connectionStatus} />
                      {!c.isActive && <Badge variant="neutral" label="paused" />}
                    </div>
                    <div className="ccx-channel-row__meta">
                      <span>Last connected: {formatTime(c.lastConnectedAt)}</span>
                      {c.connectionError && (
                        <span className="ccx-channel-row__error">{c.connectionError}</span>
                      )}
                      {typeof widgetKey === 'string' && widgetKey && (
                        <span className="ccx-channel-row__widget">
                          Widget key: <code>{widgetKey}</code>
                        </span>
                      )}
                    </div>
                    {confirmDeleteId === c.id && (
                      <div className="ccx-channel-row__confirm" data-testid={`channel-delete-confirm-${c.id}`}>
                        <Text type="supporting">Delete this channel? This cannot be undone.</Text>
                        <div className="ccx-channel-row__actions">
                          <Button
                            label={busyId === c.id ? 'Deleting…' : 'Confirm delete'}
                            variant="primary"
                            size="sm"
                            isDisabled={busyId === c.id}
                            onClick={() => void remove(c.id)}
                            data-testid={`channel-delete-confirm-btn-${c.id}`}
                          />
                          <Button
                            label="Keep"
                            variant="ghost"
                            size="sm"
                            onClick={() => setConfirmDeleteId(null)}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="ccx-channel-row__actions">
                    <DropdownMenu
                      button={{
                        icon: <KebabIcon />,
                        label: 'Channel actions',
                        isIconOnly: true,
                        variant: 'ghost',
                        size: 'sm',
                      }}
                      data-testid={`channel-menu-${c.id}`}
                      items={[
                        { id: 'reconnect', label: 'Reconnect', onClick: () => void reconnect(c.id) },
                        ...(oauthCapable
                          ? [
                              {
                                id: 'reauth',
                                label: 'Re-authenticate',
                                onClick: () => void startOAuth(c.platform),
                              },
                            ]
                          : []),
                        { id: 'rename', label: 'Rename', onClick: () => openRename(c) },
                        {
                          id: 'copy-id',
                          label: copiedId === c.id ? 'Copied!' : 'Copy ID',
                          onClick: () => void copyId(c.id),
                          hasCloseOnSelect: copiedId === c.id,
                        },
                        { type: 'divider' as const },
                        {
                          id: 'delete',
                          label: 'Delete',
                          variant: 'destructive' as const,
                          onClick: () => setConfirmDeleteId(c.id),
                        },
                      ]}
                    />
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog isOpen={connectOpen} purpose="form" onOpenChange={(open) => { if (!open) closeDialog(); }}>
        <div className="ccx-dialog">
          <div className="ccx-dialog__head">
            <Heading level={2}>{editingId ? 'Rename channel' : 'Connect channel'}</Heading>
            <Button
              label="Close"
              variant="ghost"
              size="md"
              icon={<XMarkIcon />}
              isIconOnly
              onClick={closeDialog}
              data-testid="channels-dialog-close"
            />
          </div>
          <div className="ccx-dialog__body">
            <VStack gap={4}>
              {editingId ? (
                <>
                  <TextInput
                    label="Channel name"
                    value={name}
                    onChange={setName}
                    placeholder="e.g. Support WhatsApp"
                    isRequired
                  />
                  {formError && (
                    <Text role="alert" style={{ color: 'var(--color-error)' }}>
                      {formError}
                    </Text>
                  )}
                  <div className="ccx-dialog__actions">
                    <Button label="Cancel" variant="ghost" size="md" onClick={closeDialog} />
                    <Button
                      label={saving ? 'Saving…' : 'Save'}
                      variant="primary"
                      size="md"
                      isDisabled={saving}
                      onClick={() => void create()}
                      data-testid="channels-rename-submit"
                    />
                  </div>
                </>
              ) : (
                <>
                  <Selector
                    label="Platform"
                    value={platformId}
                    onChange={(v) => {
                      const id = String(v);
                      setPlatformId(id);
                      setCreds({});
                      setFormError(null);
                      void checkOauth(id);
                    }}
                    options={platforms.map((p) => ({ value: p.id, label: p.name }))}
                    placeholder="Choose a platform…"
                  />
                  {platform?.description && (
                    <Text type="supporting" color="secondary">
                      {platform.description}
                    </Text>
                  )}
                  {oauthKind && (
                    <div className="ccx-channel-oauth">
                      {oauthState?.checking && <Text type="supporting">Checking one-click connect…</Text>}
                      {!oauthState?.checking && oauthState?.configured && (
                        <Button
                          label={`Connect with ${oauthKind.label}`}
                          variant="primary"
                          size="md"
                          width="fill"
                          isDisabled={oauthBusy}
                          onClick={() => void startOAuth()}
                          data-testid="channels-oauth-submit"
                        />
                      )}
                      {!oauthState?.checking && oauthState && !oauthState.configured && (
                        <Text type="supporting" color="secondary">
                          One-click {oauthKind.label} connect isn&apos;t set up on this workspace yet —
                          use the manual form below (same as AllPost&apos;s own connect flow).
                        </Text>
                      )}
                      <Divider label="or connect manually" />
                    </div>
                  )}
                  <TextInput
                    label="Channel name"
                    value={name}
                    onChange={setName}
                    placeholder="e.g. Support WhatsApp"
                    isRequired
                  />
                  {(platform?.fields ?? []).map((f) => (
                    <TextInput
                      key={f.key}
                      label={f.label}
                      type={f.type === 'number' ? 'text' : f.type}
                      value={creds[f.key] ?? f.default ?? ''}
                      onChange={(v) => setCreds((prev) => ({ ...prev, [f.key]: v }))}
                      placeholder={f.placeholder}
                      isRequired={f.required}
                    />
                  ))}
                  {formError && (
                    <Text role="alert" style={{ color: 'var(--color-error)' }}>
                      {formError}
                    </Text>
                  )}
                  <div className="ccx-dialog__actions">
                    <Button label="Cancel" variant="ghost" size="md" onClick={closeDialog} />
                    <Button
                      label={saving ? 'Connecting…' : 'Connect'}
                      variant="primary"
                      size="md"
                      isDisabled={saving}
                      onClick={() => void create()}
                      data-testid="channels-connect-submit"
                    />
                  </div>
                </>
              )}
            </VStack>
          </div>
        </div>
      </Dialog>
    </main>
  );
}
