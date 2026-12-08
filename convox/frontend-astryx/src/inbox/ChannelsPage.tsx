// ConvoCX channels page — native multi-channel connect (F-09..F-16).
// Lists connected channels with live status, connects new ones through the
// backend's platform catalog (dynamic credential forms), and supports
// reconnect + delete. Test keys land here: every platform accepts manual
// credentials today; owned-OAuth buttons light up per provider as Meta
// verification completes (CON-839).

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Center,
  Dialog,
  EmptyState,
  Heading,
  Selector,
  Text,
  TextInput,
  VStack,
} from '@astryxdesign/core';
import { api } from './api';
import type { Channel, ChannelPlatform } from './types';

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
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ch, pf] = await Promise.all([api.listChannels(), api.listChannelPlatforms()]);
      setChannels(ch.channels);
      setPlatforms(pf.platforms);
    } catch (err: any) {
      setError(err?.message ?? 'Could not load channels.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const platform = useMemo(
    () => platforms.find((p) => p.id === platformId) ?? null,
    [platforms, platformId],
  );

  const openConnect = () => {
    setPlatformId('');
    setName('');
    setCreds({});
    setFormError(null);
    setConnectOpen(true);
  };

  const create = async () => {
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
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    setConfirmDeleteId(null);
    setBusyId(id);
    setError(null);
    try {
      await api.deleteChannel(id);
      await load();
    } catch (err: any) {
      setError(err?.message ?? 'Could not delete the channel.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <main className="ccx-page" data-testid="channels-page">
      <div className="ccx-page__head">
        <div>
          <h1 className="ccx-page__title">Channels</h1>
          <Text type="supporting" color="secondary">
            Connect WhatsApp, Messenger, Instagram, email, SMS and web chat. Manual credentials work
            today; owned OAuth arrives per provider as verification completes.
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

      {loading && <Text type="supporting">Loading channels…</Text>}

      {!loading && !error && channels.length === 0 && (
        <Card style={{ marginTop: 'var(--space-6)', width: '100%' }}>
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
                  </div>
                  <div className="ccx-channel-row__actions">
                    <Button
                      label={busyId === c.id ? 'Working…' : 'Reconnect'}
                      variant="secondary"
                      size="sm"
                      isDisabled={busyId === c.id}
                      onClick={() => void reconnect(c.id)}
                      data-testid={`channel-reconnect-${c.id}`}
                    />
                    <Button
                      label={confirmDeleteId === c.id ? 'Click to confirm delete' : 'Delete'}
                      variant={confirmDeleteId === c.id ? 'primary' : 'ghost'}
                      size="sm"
                      isDisabled={busyId === c.id}
                      onClick={() => void remove(c.id)}
                      data-testid={`channel-delete-${c.id}`}
                    />
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog
        isOpen={connectOpen}
        purpose="form"
        onOpenChange={(open) => {
          if (!open) setConnectOpen(false);
        }}
      >
        <VStack gap={4}>
          <Heading level={2}>Connect channel</Heading>
          <Selector
            label="Platform"
            value={platformId}
            onChange={(v) => {
              setPlatformId(v as string);
              setCreds({});
              setFormError(null);
            }}
            options={platforms.map((p) => ({ value: p.id, label: p.name }))}
            placeholder="Choose a platform…"
          />
          {platform?.description && (
            <Text type="supporting" color="secondary">
              {platform.description}
            </Text>
          )}
          {platform?.oauth && (
            <Text type="supporting" color="secondary">
              Owned OAuth for {platform.name} arrives with verification — use manual credentials for now.
            </Text>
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
            <Button label="Cancel" variant="ghost" size="md" onClick={() => setConnectOpen(false)} />
            <Button
              label={saving ? 'Connecting…' : 'Connect'}
              variant="primary"
              size="md"
              isDisabled={saving}
              onClick={() => void create()}
              data-testid="channels-connect-submit"
            />
          </div>
        </VStack>
      </Dialog>
    </main>
  );
}
