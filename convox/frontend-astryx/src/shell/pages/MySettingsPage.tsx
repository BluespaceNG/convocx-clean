/**
 * My Settings (user-level — distinct from workspace settings): profile
 * (display name + avatar) and security (password change).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, TextInput, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import './pages.css';

export interface MySettingsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function MySettingsPage(_props: MySettingsPageProps) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changingPw, setChangingPw] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const me = await api.me();
      setName(me.user.displayName ?? '');
      setAvatar(me.user.avatarUrl ?? null);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Failed to load profile', type: 'error' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const pickAvatar = async (file: File) => {
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not read the file'));
        reader.readAsDataURL(file);
      });
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      const ctx2d = canvas.getContext('2d');
      if (!ctx2d) throw new Error('Canvas unavailable');
      const side = Math.min(img.width, img.height);
      ctx2d.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
      setAvatar(canvas.toDataURL('image/jpeg', 0.82));
      setDirty(true);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Avatar failed', type: 'error' });
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      await api.updateMe({ displayName: name.trim(), avatar });
      toast({ body: 'Profile saved' });
      setDirty(false);
      setTimeout(() => window.location.reload(), 500);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async () => {
    if (!currentPassword || newPassword.length < 8) {
      toast({ body: 'New password must be at least 8 characters', type: 'error' });
      return;
    }
    setChangingPw(true);
    try {
      await api.changePassword({ currentPassword, newPassword });
      toast({ body: 'Password changed' });
      setCurrentPassword('');
      setNewPassword('');
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Password change failed', type: 'error' });
    } finally {
      setChangingPw(false);
    }
  };

  return (
    <div className="ccx-templates ccx-page">
      <div className="ccx-page__header" data-testid="ccx-templates-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">My Settings</h1>
          <p className="ccx-page__desc">Your profile and password.</p>
        </div>
      </div>
    <section className="ccx-wssettings__card" data-testid="my-profile">
      <h2 className="ccx-templates__wa-title">Profile</h2>
        <p className="ccx-channels__cred-desc">Your personal details — separate from workspace settings.</p>
      <div className="ccx-wssettings__detail-row">
        <span className="ccx-wssettings__detail-label">Avatar</span>
        {avatar ? (
          <img className="ccx-wssettings__avatar" src={avatar} alt="Your avatar" data-testid="my-avatar" />
        ) : (
          <span className="ccx-wssettings__avatar">{(name || 'U').charAt(0).toUpperCase()}</span>
        )}
        <span className="ccx-wssettings__avatar-actions">
          <Button label="Replace" variant="ghost" size="sm" onClick={() => fileRef.current?.click()} data-testid="my-avatar-replace" />
        </span>
        <span className="ccx-channels__cred-desc">A square image works best — up to 5 MB.</span>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void pickAvatar(f);
            e.target.value = '';
          }}
        />
      </div>
      <div className="ccx-wssettings__detail-row">
        <span className="ccx-wssettings__detail-label">Name</span>
        <div style={{ flex: 1, maxWidth: 380 }}>
          <TextInput autoComplete="off" label="" value={name} onChange={(v) => { setName(v); setDirty(true); }} data-testid="my-name-input" />
        </div>
      </div>
      <Button label="Save" variant="primary" isDisabled={saving || (!dirty && !name.trim())} onClick={() => void save()} data-testid="my-profile-save" />
    </section>

    <section className="ccx-wssettings__card" data-testid="my-security">
      <h2 className="ccx-templates__wa-title">Password</h2>
      <TextInput autoComplete="current-password" label="Current password" type="password" value={currentPassword} onChange={setCurrentPassword} data-testid="my-pw-current" />
      <TextInput autoComplete="new-password" label="New password" type="password" placeholder="At least 8 characters" value={newPassword} onChange={setNewPassword} data-testid="my-pw-new" />
      <Button label="Change password" variant="primary" isDisabled={changingPw || !currentPassword || newPassword.length < 8} onClick={() => void changePassword()} data-testid="my-pw-save" />
    </section>
  </div>
  );
}
