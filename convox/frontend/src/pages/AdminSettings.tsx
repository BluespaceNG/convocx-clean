import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import * as adminApi from '../api/admin';

export function AdminSettings() {
  const { token, logout } = useAuth();
  const { addToast } = useToast();
  const [tab, setTab] = useState<'system' | 'notifications' | 'security'>('system');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [enforce2FA, setEnforce2FA] = useState(false);
  const [emailNotifications, setEmailNotifications] = useState(true);
  const [featureFlags, setFeatureFlags] = useState({ ai: true, whatsappSignup: true, voice: false, api: true });
  const [alertThresholds, setAlertThresholds] = useState({ maxConversations: '5000', maxMembers: '100', diskPercent: '85' });
  const [sessionTimeout, setSessionTimeout] = useState('480');
  const [ipWhitelist, setIpWhitelist] = useState('');

  const fetchData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const settings = await adminApi.getSettings(token);
      if (settings.maintenanceMode !== undefined) setMaintenanceMode(Boolean(settings.maintenanceMode));
      if (settings.featureFlags) setFeatureFlags(settings.featureFlags as typeof featureFlags);
      if (settings.emailNotifications !== undefined) setEmailNotifications(Boolean(settings.emailNotifications));
      if (settings.alertThresholds) {
        const t = settings.alertThresholds as Record<string, unknown>;
        setAlertThresholds({
          maxConversations: String(t.maxConversations ?? '5000'),
          maxMembers: String(t.maxMembers ?? '100'),
          diskPercent: String(t.diskPercent ?? '85'),
        });
      }
      if (settings.enforce2fa !== undefined) setEnforce2FA(Boolean(settings.enforce2fa));
      if (settings.sessionTimeoutMinutes !== undefined) setSessionTimeout(String(settings.sessionTimeoutMinutes));
      if (settings.ipWhitelist) setIpWhitelist((settings.ipWhitelist as string[]).join('\n'));
    } catch (err: any) {
      if (err.status === 401 || err.status === 403) { logout(); return; }
      setError(err.message || 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, [token, logout]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const handleSave = useCallback(async () => {
    if (!token) return;
    setSaving(true);
    try {
      await adminApi.updateSettings({
        maintenanceMode,
        featureFlags,
        emailNotifications,
        alertThresholds: {
          maxConversations: parseInt(alertThresholds.maxConversations, 10) || 5000,
          maxMembers: parseInt(alertThresholds.maxMembers, 10) || 100,
          diskPercent: parseInt(alertThresholds.diskPercent, 10) || 85,
        },
        enforce2fa: enforce2FA,
        sessionTimeoutMinutes: parseInt(sessionTimeout, 10) || 480,
        ipWhitelist: ipWhitelist.split('\n').filter(Boolean),
      }, token);
      addToast('Settings saved successfully.', 'success');
    } catch (err: any) {
      if (err.status === 401 || err.status === 403) { logout(); return; }
      addToast(err.message || 'Failed to save settings', 'error');
    } finally {
      setSaving(false);
    }
  }, [token, maintenanceMode, featureFlags, emailNotifications, alertThresholds, enforce2FA, sessionTimeout, ipWhitelist, addToast, logout]);

  const tabs = [
    { key: 'system' as const, label: 'System', icon: <><path d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/><circle cx="12" cy="12" r="3"/></> },
    { key: 'notifications' as const, label: 'Notifications', icon: <><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/></> },
    { key: 'security' as const, label: 'Security', icon: <><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></> },
  ];

  if (loading) {
    return (
      <div style={{ maxWidth: '720px' }}>
        <div style={{ marginBottom: 'var(--space-8)' }}>
          <div style={{ height: 28, width: 200, background: 'var(--bg-surface-sunken)', borderRadius: 'var(--radius-sm)', marginBottom: 'var(--space-1)' }} />
          <div style={{ height: 16, width: 300, background: 'var(--bg-surface-sunken)', borderRadius: 'var(--radius-sm)' }} />
        </div>
        <div style={{ height: 36, width: 300, background: 'var(--bg-surface-sunken)', borderRadius: 'var(--radius-lg)', marginBottom: 'var(--space-6)' }} />
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} style={{ height: 120, background: 'var(--bg-surface-sunken)', borderRadius: 'var(--radius-xl)', marginBottom: 'var(--space-4)' }} />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ maxWidth: '720px' }}>
        <div style={{ marginBottom: 'var(--space-8)' }}>
          <h1 style={{ fontSize: 'var(--text-2xl)', fontWeight: 'var(--font-weight-bold)', margin: '0 0 var(--space-1)' }}>Settings</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)', margin: 0 }}>Platform configuration and system settings</p>
        </div>
        <div style={{ padding: 'var(--space-4)', background: 'var(--status-danger-bg)', color: 'var(--status-danger-fg)', borderRadius: 'var(--radius-lg)', fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
          {error}
          <button onClick={fetchData} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: 'var(--text-link)', cursor: 'pointer', fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-medium)', fontFamily: 'inherit' }}>Retry</button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: '720px' }}>
      <div style={{ marginBottom: 'var(--space-8)' }}>
        <h1 style={{ fontSize: 'var(--text-2xl)', fontWeight: 'var(--font-weight-bold)', margin: '0 0 var(--space-1)' }}>Settings</h1>
        <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)', margin: 0 }}>Platform configuration and system settings</p>
      </div>

      <div style={{ display: 'flex', gap: 'var(--space-1)', marginBottom: 'var(--space-6)', background: 'var(--bg-surface-sunken)', padding: 'var(--space-1)', borderRadius: 'var(--radius-lg)', width: 'fit-content' }}>
        {tabs.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)} style={{
            padding: 'var(--space-2) var(--space-4)', borderRadius: 'var(--radius-md)',
            border: 'none', cursor: 'pointer', fontSize: 'var(--text-sm)',
            fontWeight: 'var(--font-weight-medium)', fontFamily: 'inherit',
            background: tab === t.key ? 'var(--bg-surface)' : 'transparent',
            color: tab === t.key ? 'var(--text-primary)' : 'var(--text-secondary)',
            boxShadow: tab === t.key ? 'var(--shadow-sm)' : undefined,
            display: 'flex', alignItems: 'center', gap: 'var(--space-2)',
          }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{t.icon}</svg>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'system' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <Card title="Maintenance Mode">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 'var(--space-4)' }}>
              <div>
                <div style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-medium)', marginBottom: 'var(--space-1)' }}>Enable maintenance mode</div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                  When enabled, all non-admin users will see a maintenance page. Admins retain full access.
                </div>
              </div>
              <Toggle checked={maintenanceMode} onChange={setMaintenanceMode} label="Enable maintenance mode" />
            </div>
            {maintenanceMode && (
              <div style={{ marginTop: 'var(--space-3)', padding: 'var(--space-3)', borderRadius: 'var(--radius-md)', background: 'var(--status-warning-bg)', border: '1px solid color-mix(in srgb, var(--status-warning-fg) 20%, transparent)', color: 'var(--status-warning-fg)', fontSize: 'var(--text-xs)' }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: 'middle', marginRight: 'var(--space-1)' }}><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
                All non-admin users will see a maintenance page. Admins retain full access.
              </div>
            )}
          </Card>

          <Card title="Feature Flags">
            {[
              { key: 'ai', label: 'AI Features', desc: 'Enable AI-powered features including smart replies and auto-tagging', icon: <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/> },
              { key: 'whatsappSignup', label: 'WhatsApp Embedded Signup', desc: 'Allow customers to sign up for WhatsApp Business directly', icon: <><circle cx="12" cy="12" r="10"/><path d="M8 12l3 3 5-6"/></> },
              { key: 'voice', label: 'Voice Calls', desc: 'Enable voice call functionality for support agents', icon: <path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07 19.5 19.5 0 01-6-6 19.79 19.79 0 01-3.07-8.67A2 2 0 014.11 2h3a2 2 0 012 1.72c.127.96.361 1.903.7 2.81a2 2 0 01-.45 2.11L8.09 9.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0122 16.92z"/> },
              { key: 'api', label: 'API Access', desc: 'Allow external API access for integrations', icon: <><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></> },
            ].map(({ key, label, desc, icon }) => (
              <div key={key} style={{ paddingTop: 'var(--space-3)', borderTop: key !== 'ai' ? '1px solid var(--border-subtle)' : 'none' }}>
                <SettingToggle
                  icon={icon}
                  label={label}
                  desc={desc}
                  checked={featureFlags[key as keyof typeof featureFlags]}
                  onChange={(v) => setFeatureFlags(f => ({ ...f, [key]: v }))}
                />
              </div>
            ))}
          </Card>

          <button onClick={handleSave} disabled={saving} style={{
            alignSelf: 'flex-start', padding: 'var(--space-3) var(--space-6)',
            background: saving ? 'var(--interactive-primary-subtle)' : 'var(--interactive-primary)',
            color: saving ? 'var(--text-muted)' : 'var(--text-on-primary)',
            borderRadius: 'var(--radius-md)', border: 'none', cursor: saving ? 'not-allowed' : 'pointer',
            fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-semibold)',
            fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 'var(--space-2)',
          }}>{saving ? 'Saving...' : 'Save Changes'}</button>
        </div>
      )}

      {tab === 'notifications' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <Card title="Email Notifications">
            <SettingToggle
              icon={<><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 01-2.06 0L2 7"/></>}
              label="Enable email notifications"
              desc="Send email alerts for important platform events"
              checked={emailNotifications}
              onChange={setEmailNotifications}
            />
          </Card>

          <Card title="Alert Thresholds">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
              <InputField label="Max conversations before alert" value={alertThresholds.maxConversations} onChange={v => setAlertThresholds(t => ({ ...t, maxConversations: v }))} />
              <InputField label="Max team members before alert" value={alertThresholds.maxMembers} onChange={v => setAlertThresholds(t => ({ ...t, maxMembers: v }))} />
              <InputField label="Disk usage alert threshold (%)" value={alertThresholds.diskPercent} onChange={v => setAlertThresholds(t => ({ ...t, diskPercent: v }))} />
            </div>
          </Card>

          <button onClick={handleSave} disabled={saving} style={{
            alignSelf: 'flex-start', padding: 'var(--space-3) var(--space-6)',
            background: saving ? 'var(--interactive-primary-subtle)' : 'var(--interactive-primary)',
            color: saving ? 'var(--text-muted)' : 'var(--text-on-primary)',
            borderRadius: 'var(--radius-md)', border: 'none', cursor: saving ? 'not-allowed' : 'pointer',
            fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-semibold)',
            fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 'var(--space-2)',
          }}>{saving ? 'Saving...' : 'Save Changes'}</button>
        </div>
      )}

      {tab === 'security' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <Card title="Two-Factor Authentication">
            <SettingToggle
              icon={<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></>}
              label="Enforce 2FA"
              desc="Require two-factor authentication for all admin accounts"
              checked={enforce2FA}
              onChange={setEnforce2FA}
            />
            {enforce2FA && (
              <div style={{ marginTop: 'var(--space-3)', padding: 'var(--space-3)', borderRadius: 'var(--radius-md)', background: 'var(--interactive-primary-subtle)', border: '1px solid color-mix(in srgb, var(--interactive-primary) 20%, transparent)', color: 'var(--interactive-primary)', fontSize: 'var(--text-xs)' }}>
                All admins will be required to set up two-factor authentication on their next login.
              </div>
            )}
          </Card>

          <Card title="Session Management">
            <InputField label="Session Timeout (minutes)" value={sessionTimeout} onChange={setSessionTimeout} />
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 'var(--space-1)' }}>
              Users will be logged out after this period of inactivity.
            </div>
          </Card>

          <Card title="IP Whitelist">
            <div style={{ marginBottom: 'var(--space-2)' }}>
              <div style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-medium)', marginBottom: 'var(--space-1)' }}>Allowed IPs</div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginBottom: 'var(--space-2)' }}>
                Enter one CIDR range or IP address per line. Leave empty to allow all.
              </div>
            </div>
            <textarea
              rows={5}
              value={ipWhitelist}
              onChange={e => setIpWhitelist(e.target.value)}
              placeholder={'192.168.1.0/24\n10.0.0.0/8'}
              style={{
                width: '100%', padding: 'var(--space-3)',
                borderRadius: 'var(--radius-md)', border: '1px solid var(--border-default)',
                background: 'var(--bg-surface-sunken)', color: 'var(--text-primary)',
                fontSize: 'var(--text-sm)', fontFamily: 'var(--font-mono)',
                outline: 'none', resize: 'vertical', boxSizing: 'border-box',
              }}
            />
          </Card>

          <button onClick={handleSave} disabled={saving} style={{
            alignSelf: 'flex-start', padding: 'var(--space-3) var(--space-6)',
            background: saving ? 'var(--interactive-primary-subtle)' : 'var(--interactive-primary)',
            color: saving ? 'var(--text-muted)' : 'var(--text-on-primary)',
            borderRadius: 'var(--radius-md)', border: 'none', cursor: saving ? 'not-allowed' : 'pointer',
            fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-semibold)',
            fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 'var(--space-2)',
          }}>{saving ? 'Saving...' : 'Save Changes'}</button>
        </div>
      )}
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-default)', borderRadius: 'var(--radius-xl)', padding: 'var(--space-5)' }}>
      <h3 style={{ fontSize: 'var(--text-base)', fontWeight: 'var(--font-weight-semibold)', margin: '0 0 var(--space-4)' }}>{title}</h3>
      {children}
    </div>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      onClick={() => onChange(!checked)}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      style={{
        width: 44, height: 24, borderRadius: 'var(--radius-pill)',
        background: checked ? 'var(--interactive-primary)' : 'var(--border-strong)',
        border: 'none', cursor: 'pointer', position: 'relative', flexShrink: 0,
        transition: 'background var(--duration-quick) var(--ease-standard)',
        minWidth: 44, minHeight: 24, padding: 0,
      }}
    >
      <span style={{
        position: 'absolute', top: 2, left: checked ? 22 : 2,
        width: 20, height: 20, borderRadius: '50%', background: 'var(--color-neutral-0)',
        transition: 'left var(--duration-quick) var(--ease-standard)',
        boxShadow: 'var(--shadow-sm)',
      }} />
    </button>
  );
}

function SettingToggle({ icon, label, desc, checked, onChange }: {
  icon: JSX.Element; label: string; desc: string; checked: boolean; onChange: (v: boolean) => void;
}) {
  return (
    <div style={{ display: 'flex', gap: 'var(--space-3)' }}>
      <div style={{ color: 'var(--text-muted)', flexShrink: 0, marginTop: 2 }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
      </div>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-medium)' }}>{label}</div>
        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{desc}</div>
      </div>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

function InputField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-medium)', display: 'block', marginBottom: 'var(--space-1)', color: 'var(--text-primary)' }}>{label}</label>
      <input type="text" value={value} onChange={e => onChange(e.target.value)} style={{
        width: 160, padding: 'var(--space-2) var(--space-3)',
        borderRadius: 'var(--radius-md)', border: '1px solid var(--border-default)',
        background: 'var(--bg-surface-sunken)', color: 'var(--text-primary)',
        fontSize: 'var(--text-sm)', fontFamily: 'inherit', outline: 'none',
        minHeight: 'var(--control-height-md)', boxSizing: 'border-box',
      }} />
    </div>
  );
}
