/**
 * Settings — profile, workspace preferences, and admin platform settings
 * (live over /api/account + /api/admin/settings for admins).
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, TextInput, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import { useAuth } from '../../inbox/auth';
import './pages.css';

export interface SettingsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

interface AccountInfo {
  accountId?: string;
  accountName?: string;
  userEmail?: string;
  role?: string;
  roleLabel?: string;
  plan?: { tier: string; status?: string };
  limits?: { channels?: number; conversationsPerDay?: number; users?: number };
  trial?: { daysLeft: number } | null;
}

export function SettingsPage(_props: SettingsPageProps) {
  const toast = useToast();
  const { user } = useAuth();
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [, setSaving] = useState(false);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [isAdmin, setIsAdmin] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const acc = await api.getAccount();
      setAccount(acc.account as unknown as AccountInfo);
      try {
        const s = await api.adminSettings();
        setSettings(s);
        setIsAdmin(true);
      } catch {
        setIsAdmin(false); // non-admin — admin settings section hidden
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const savePlatformSetting = async (key: string, value: unknown) => {
    setSaving(true);
    try {
      await api.updateAdminSettings({ [key]: value });
      toast({ body: 'Setting saved' });
      setSettings((prev) => ({ ...prev, [key]: value }));
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const boolSetting = (key: string) => settings[key] === true;

  return (
    <div className="ccx-settings ccx-page">
      <div className="ccx-page__header" data-testid="ccx-settings-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Settings</h1>
          <p className="ccx-page__desc">Workspace preferences.</p>
        </div>
      </div>
    {loading ? (
      <div className="ccx-channels__state" data-testid="settings-loading">Loading settings…</div>
    ) : error ? (
      <div className="ccx-channels__state ccx-channels__state--error" data-testid="settings-error">
        {error}
        <Button label="Retry" variant="ghost" onClick={() => void load()} />
      </div>
    ) : (
      <>
        <div className="ccx-services__card" data-testid="settings-profile">
          <h4 className="ccx-services__card-title">Profile</h4>
          <div className="ccx-settings__grid">
            <TextInput autoComplete="off" label="Display name" value={user?.displayName ?? ''} onChange={() => undefined} isDisabled data-testid="settings-name" />
            <TextInput autoComplete="off" label="Email" value={user?.email ?? ''} onChange={() => undefined} isDisabled data-testid="settings-email" />
            <TextInput autoComplete="off" label="Workspace" value={account?.accountName ?? ''} onChange={() => undefined} isDisabled data-testid="settings-workspace" />
          </div>
          <p className="ccx-channels__cred-desc">
            Profile changes currently go through the account API — edit is read-only in this phase.
          </p>
        </div>

        <div className="ccx-services__card" data-testid="settings-limits">
          <h4 className="ccx-services__card-title">Plan &amp; usage</h4>
          <div className="ccx-settings__rows">
            <div className="ccx-settings__row">
              <span className="ccx-services__label">Plan</span>
              <span className="ccx-settings__value">{account?.plan?.tier ?? 'starter'}</span>
            </div>
            <div className="ccx-settings__row">
              <span className="ccx-services__label">Role</span>
              <span className="ccx-settings__value">{account?.roleLabel ?? user?.role ?? '—'}</span>
            </div>
            <div className="ccx-settings__row">
              <span className="ccx-services__label">Channel limit</span>
              <span className="ccx-settings__value">{account?.limits?.channels ?? '—'}</span>
            </div>
            <div className="ccx-settings__row">
              <span className="ccx-services__label">Conversations / day</span>
              <span className="ccx-settings__value">{account?.limits?.conversationsPerDay ?? '—'}</span>
            </div>
            {account?.trial?.daysLeft != null && (
              <div className="ccx-settings__row">
                <span className="ccx-services__label">Trial</span>
                <span className="ccx-settings__value">{account.trial.daysLeft} days left</span>
              </div>
            )}
          </div>
        </div>

        {isAdmin && (
          <div className="ccx-services__card" data-testid="settings-admin">
            <h4 className="ccx-services__card-title">Workspace administration</h4>
            <div className="ccx-settings__rows">
              {[
                { key: 'enforce_2fa', label: 'Enforce two-factor authentication' },
                { key: 'maintenance_mode', label: 'Maintenance mode' },
                { key: 'email_notifications', label: 'Email notifications' },
              ].map(({ key, label }) => (
                <div className="ccx-settings__row" key={key}>
                  <span className="ccx-services__label">{label}</span>
                  <label className="ccx-services__check">
                    <input
                      type="checkbox"
                      checked={boolSetting(key)}
                      onChange={(e) => void savePlatformSetting(key, e.target.checked)}
                      data-testid={`settings-${key}`}
                    />
                  </label>
                </div>
              ))}
            </div>
            <p className="ccx-channels__cred-desc">Saved straight to platform settings (live).</p>
          </div>
        )}
      </>
    )}
  </div>
  );
}
