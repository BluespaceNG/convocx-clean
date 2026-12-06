import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { SettingsNav } from '../components/SettingsNav';
import '../styles/profile.css';

const PROFILE_KEY = 'convox-profile';

interface ProfileData {
  firstName: string;
  lastName: string;
  displayName: string;
  phone: string;
  timezone: string;
  emailNotifications: boolean;
  pushNotifications: boolean;
  digestFrequency: string;
  sound: boolean;
}

const DEFAULT_PROFILE: ProfileData = {
  firstName: '',
  lastName: '',
  displayName: '',
  phone: '',
  timezone: 'Pacific Time (US & Canada)',
  emailNotifications: true,
  pushNotifications: true,
  digestFrequency: 'Daily',
  sound: true,
};

function loadProfile(): ProfileData {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) return { ...DEFAULT_PROFILE, ...JSON.parse(raw) };
  } catch {
    // ignore malformed storage
  }
  return { ...DEFAULT_PROFILE };
}

const TIMEZONES = ['Pacific Time (US & Canada)', 'Eastern Time (US & Canada)', 'UTC'];

function initialsFromEmail(email: string): string {
  const name = email.split('@')[0] || '';
  const parts = name.split(/[._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (name.slice(0, 2) || '??').toUpperCase();
}

// 0-4 bars: length>=8, uppercase, number, symbol — same rule as the mockup.
function passwordStrength(value: string): { score: number; color: 'red' | 'amber' | 'green' } {
  let score = 0;
  if (value.length >= 8) score++;
  if (/[A-Z]/.test(value)) score++;
  if (/[0-9]/.test(value)) score++;
  if (/[^A-Za-z0-9]/.test(value)) score++;
  const color = score >= 4 ? 'green' : score >= 3 ? 'amber' : 'red';
  return { score, color };
}

interface ToggleProps {
  label: string;
  desc?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}

function Toggle({ label, desc, checked, onChange }: ToggleProps) {
  const toggle = () => onChange(!checked);
  return (
    <div className="toggle-row">
      <div className="toggle-info">
        <div className="label">{label}</div>
        {desc && <div className="desc">{desc}</div>}
      </div>
      <div
        className="toggle-switch"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        tabIndex={0}
        onClick={toggle}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { toggle(); e.preventDefault(); } }}
      />
    </div>
  );
}

const OAUTH_PROVIDERS = ['Google', 'GitHub', 'Microsoft'];

export function ProfilePage() {
  const { account, loading: authLoading } = useAuth();
  const [profile, setProfile] = useState<ProfileData>(loadProfile);
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((kind: 'success' | 'error', message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ kind, message });
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  }, []);

  useEffect(() => {
    if (account?.userEmail && !profile.displayName) {
      const local = account.userEmail.split('@')[0] || '';
      const pretty = local.split(/[._-]+/).filter(Boolean)
        .map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
      setProfile((p) => ({ ...p, displayName: pretty }));
    }
  }, [account?.userEmail]);

  const update = <K extends keyof ProfileData>(key: K, value: ProfileData[K]) => {
    setProfile((p) => ({ ...p, [key]: value }));
  };

  const handleSave = () => {
    if (currentPw || newPw || confirmPw) {
      if (newPw.length < 8 || !/[A-Z]/.test(newPw) || !/[0-9]/.test(newPw)) {
        showToast('error', 'Password must be at least 8 characters with 1 uppercase letter and 1 number.');
        return;
      }
      if (newPw !== confirmPw) {
        showToast('error', 'New passwords do not match.');
        return;
      }
      showToast('error', 'Self-serve password change is not available yet — use "Forgot password" on the login page.');
      return;
    }
    try {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
      showToast('success', 'Profile updated successfully');
    } catch {
      showToast('error', 'Failed to save changes');
    }
  };

  const strength = passwordStrength(newPw);
  const email = account?.userEmail ?? '';
  const initials = profile.displayName
    ? profile.displayName.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase()
    : initialsFromEmail(email);

  if (authLoading) {
    return (
      <div className="page-profile">
        <div className="layout">
          <SettingsNav />
          <main className="content" id="content-area" aria-busy="true">
            <div className="avatar-group">
              <div className="skeleton" style={{ width: 96, height: 96, borderRadius: 'var(--radius-circle)' }} />
            </div>
            <div style={{ marginBottom: 'var(--space-6)' }}>
              <div className="skeleton skeleton-text" style={{ width: 150, height: 20, marginBottom: 12 }} />
              <div className="form-row">
                <div className="skeleton" style={{ height: 36, borderRadius: 'var(--radius-md)' }} />
                <div className="skeleton" style={{ height: 36, borderRadius: 'var(--radius-md)' }} />
              </div>
            </div>
            <div style={{ marginBottom: 'var(--space-6)' }}>
              <div className="skeleton skeleton-text" style={{ width: 120, height: 20, marginBottom: 12 }} />
              <div className="skeleton" style={{ height: 36, borderRadius: 'var(--radius-md)', marginBottom: 8 }} />
            </div>
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="page-profile">
      <div className="layout">
        <SettingsNav />
        <main className="content" id="content-area">
          <div className="avatar-group">
            <div className="avatar-large">
              {initials}
              <div className="online-indicator" />
              <button
                className="avatar-camera"
                aria-label="Change photo"
                title="Photo upload is not available yet"
                disabled
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                  <circle cx="12" cy="13" r="4" />
                </svg>
              </button>
            </div>
            <div className="avatar-links">
              <span className="muted">Photo upload coming soon</span>
            </div>
          </div>

          <h2>Personal Information</h2>
          <div className="form-row">
            <div className="form-group">
              <label htmlFor="first-name">First Name</label>
              <input id="first-name" type="text" value={profile.firstName} onChange={(e) => update('firstName', e.target.value)} />
            </div>
            <div className="form-group">
              <label htmlFor="last-name">Last Name</label>
              <input id="last-name" type="text" value={profile.lastName} onChange={(e) => update('lastName', e.target.value)} />
            </div>
          </div>
          <div className="form-group">
            <label htmlFor="email">Email</label>
            <input id="email" type="email" value={email} disabled />
          </div>
          <div className="form-group">
            <label htmlFor="display-name">Display Name</label>
            <input id="display-name" type="text" value={profile.displayName} onChange={(e) => update('displayName', e.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="phone">Phone</label>
            <input id="phone" type="tel" value={profile.phone} onChange={(e) => update('phone', e.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="tz">Timezone</label>
            <select id="tz" value={profile.timezone} onChange={(e) => update('timezone', e.target.value)}>
              {TIMEZONES.map((tz) => <option key={tz}>{tz}</option>)}
            </select>
          </div>

          <h2>Change Password</h2>
          <div className="form-group">
            <label htmlFor="current-pw">Current Password</label>
            <input id="current-pw" type="password" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} autoComplete="current-password" />
          </div>
          <div className="form-group">
            <label htmlFor="new-pw">New Password</label>
            <input id="new-pw" type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" />
            <div className="password-strength" aria-hidden="true">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className={`pw-bar${newPw && i < strength.score ? ` filled ${strength.color}` : ''}`} />
              ))}
            </div>
            <span className="hint">Must be at least 8 characters with 1 uppercase letter and 1 number</span>
          </div>
          <div className="form-group">
            <label htmlFor="confirm-pw">Confirm New Password</label>
            <input id="confirm-pw" type="password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} autoComplete="new-password" />
          </div>

          <h2>Notification Preferences</h2>
          <Toggle
            label="Email notifications"
            desc="Receive email notifications for new messages"
            checked={profile.emailNotifications}
            onChange={(v) => update('emailNotifications', v)}
          />
          <Toggle
            label="Push notifications"
            desc="Receive push notifications"
            checked={profile.pushNotifications}
            onChange={(v) => update('pushNotifications', v)}
          />
          <div className="toggle-row" style={{ padding: 'var(--space-4) 0' }}>
            <div className="toggle-info"><div className="label">Digest frequency</div></div>
            <select
              style={{ width: 140 }}
              aria-label="Digest frequency"
              value={profile.digestFrequency}
              onChange={(e) => update('digestFrequency', e.target.value)}
            >
              <option>Daily</option>
              <option>Weekly</option>
              <option>Never</option>
            </select>
          </div>
          <Toggle
            label="Sound"
            desc="Play sound on new message"
            checked={profile.sound}
            onChange={(v) => update('sound', v)}
          />

          <h2>Connected Accounts</h2>
          {OAUTH_PROVIDERS.map((provider) => (
            <div className="connected-account" key={provider}>
              <div className="acct-icon" style={{ background: 'var(--color-neutral-100)' }}>
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                </svg>
              </div>
              <div className="acct-info">
                <div className="acct-name">{provider}</div>
                <div className="acct-email">Not connected</div>
              </div>
              <button className="btn btn-ghost btn-sm" disabled title="Account linking is not available yet">Connect</button>
            </div>
          ))}

          <h2>Active Sessions</h2>
          <div className="session-card">
            <span className="dot active" />
            <div className="session-info">
              <div className="session-device">This browser</div>
              <div className="session-meta">Active now</div>
            </div>
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-success-600)', fontWeight: 'var(--font-weight-medium)' }}>Current</span>
          </div>

          <h2 style={{ color: 'var(--color-danger-600)' }}>Delete Account</h2>
          <div className="danger-zone">
            <h3>Delete Account</h3>
            <p>Permanently delete your account and all associated data. This cannot be undone.</p>
            <button className="btn btn-danger btn-sm" disabled title="Contact support to delete your account">Delete Account</button>
          </div>
        </main>
      </div>

      <div className="save-bar">
        <span className="hint">Profile details are stored in this browser</span>
        <button className="btn btn-primary" onClick={handleSave}>Save Changes</button>
      </div>

      {toast && (
        <div className={`toast toast-${toast.kind} show`} role="status" aria-live="polite">{toast.message}</div>
      )}
    </div>
  );
}
