// ConvoCX unified inbox — login gate (CON-845, login surface CON-853 v2).
// Sign-in + sign-up on one card: SSO (AllPost, live), email/password,
// "remember me" (save login), forgot-password notice, and an account creation
// toggle wired to the backend /auth/register.

import React, { useEffect, useRef, useState } from 'react';
import {
  Button,
  Card,
  Center,
  CheckboxInput,
  Divider,
  Heading,
  Text,
  TextInput,
  VStack,
} from '@astryxdesign/core';
import { useAuth } from './auth';
import { api } from './api';
import { ChatBubbleLogo, CONVOX_WORDMARK } from '../brand/Logo';

export function LoginGate() {
  const { login, register, loading, error, sessionExpired } = useAuth();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [accountName, setAccountName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [ssoNotice, setSsoNotice] = useState<string | null>(null);
  const [forgotNotice, setForgotNotice] = useState(false);
  const autoTried = useRef(false);

  // Silent SSO (PRD B-1.1): after the first explicit AllPost connection this
  // browser resumes with zero clicks — visit → bounce through Mixpost (which
  // auto-approves returning users) → land logged in. Guards: only when a
  // previous link exists (email-only users are never bounced), not after an
  // explicit logout (tab-scoped opt-out), not on error returns (no loops),
  // and exactly once per mount (StrictMode-safe).
  useEffect(() => {
    if (autoTried.current) return;
    autoTried.current = true;
    let linked = false;
    let skipped = false;
    try {
      linked = window.localStorage.getItem('convox_sso_allpost_linked') === '1';
      skipped = window.sessionStorage.getItem('convox_sso_skip_auto') === '1';
    } catch {
      return;
    }
    if (!linked || skipped) return;
    if (window.location.hash.startsWith('#sso=')) return;
    void (async () => {
      try {
        const meta = await api.ssoStart('allpost');
        if (meta.configured && meta.authUrl) {
          try {
            window.sessionStorage.setItem('convox_sso_skip_auto', '1');
          } catch {
            // ignore — worst case is one retry next visit
          }
          setSsoNotice('Signing you in with AllPost…');
          window.location.href = meta.authUrl;
        }
      } catch {
        // Backend unreachable or SSO disabled: stay on manual login quietly.
      }
    })();
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'signup') {
      if (!accountName || !email || !password) return;
      await register({ accountName: accountName.trim(), email: email.trim(), password, displayName: accountName.trim() });
    } else {
      if (!email || !password) return;
      await login(email.trim(), password, remember);
    }
  };

  const handleAllPost = async () => {
    setSsoNotice(null);
    try {
      const meta = await api.ssoStart('allpost');
      if (meta.configured && meta.authUrl) {
        window.location.href = meta.authUrl;
        return;
      }
      setSsoNotice('AllPost SSO is being set up — use email sign-in for now.');
    } catch {
      setSsoNotice('AllPost SSO is not ready yet — use email sign-in for now.');
    }
  };

  return (
    <main>
      <Center minHeight="100vh" width="100%" padding={4}>
        <Card style={{ width: '100%', maxWidth: 400, padding: 'var(--space-8)' }}>
          <VStack gap={6} align="center" style={{ textAlign: 'center' }}>
            <ChatBubbleLogo size={56} />
            {CONVOX_WORDMARK}
            <Heading level={1}>{mode === 'signin' ? 'Sign in to your inbox' : 'Create your account'}</Heading>
            <Text type="supporting" color="secondary">
              All your conversations, one unified inbox.
            </Text>
          </VStack>

          <VStack gap={3} style={{ marginTop: 'var(--space-6)' }}>
            <Button
              label="Continue with AllPost"
              variant="secondary"
              size="md"
              width="fill"
              isDisabled={loading}
              onClick={() => void handleAllPost()}
            />
            {sessionExpired && (
              <Text role="alert" style={{ color: 'var(--color-error)', textAlign: 'center' }} data-testid="login-session-expired">
                Your session expired — please sign in again.
              </Text>
            )}
            {ssoNotice && (
              <Text type="supporting" role="status" style={{ textAlign: 'center' }}>
                {ssoNotice}
              </Text>
            )}
            <Divider label="or" />
          </VStack>

          <form onSubmit={submit} noValidate>
            <VStack gap={4} style={{ marginTop: 'var(--space-2)' }}>
              {mode === 'signup' && (
                <TextInput
                  label="Workspace / company name"
                  value={accountName}
                  onChange={setAccountName}
                  placeholder="Acme Inc."
                  autoComplete="organization"
                  isRequired
                />
              )}
              <TextInput
                label="Email address"
                type="email"
                value={email}
                onChange={setEmail}
                placeholder="you@company.com"
                autoComplete="email"
                isRequired
              />
              <TextInput
                label="Password"
                type="password"
                value={password}
                onChange={setPassword}
                placeholder={mode === 'signup' ? 'At least 8 characters' : '••••••••'}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                isRequired
              />

              {mode === 'signin' && (
                <div className="ccx-login__row">
                  <CheckboxInput
                    label="Save login on this device"
                    value={remember}
                    onChange={setRemember}
                  />
                  <button
                    type="button"
                    className="ccx-login__link"
                    onClick={() => {
                      setForgotNotice(true);
                      setSsoNotice(null);
                    }}
                  >
                    Forgot password?
                  </button>
                </div>
              )}
              {forgotNotice && (
                <Text type="supporting" role="status">
                  Password reset is on the roadmap — contact your workspace admin or sign in with the account email for now.
                </Text>
              )}

              {error && (
                <Text type="supporting" role="alert" style={{ color: 'var(--color-error)' }}>
                  {error}
                </Text>
              )}

              <Button
                label={loading ? (mode === 'signup' ? 'Creating account…' : 'Signing in…') : mode === 'signup' ? 'Create account' : 'Sign in'}
                variant="primary"
                size="md"
                isDisabled={loading}
                width="fill"
                type="submit"
              />
            </VStack>
          </form>

          <VStack gap={2} align="center" style={{ marginTop: 'var(--space-5)' }}>
            <Text type="supporting" color="secondary">
              {mode === 'signin' ? 'New to ConvoCX?' : 'Already have an account?'}
            </Text>
            <Button
              label={mode === 'signin' ? 'Create an account' : 'Back to sign in'}
              variant="ghost"
              size="sm"
              onClick={() => setMode((m) => (m === 'signin' ? 'signup' : 'signin'))}
            />
          </VStack>
        </Card>
      </Center>
    </main>
  );
}