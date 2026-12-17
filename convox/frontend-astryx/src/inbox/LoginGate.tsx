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
import { api, getToken } from './api';
import { ChatBubbleLogo, CONVOX_WORDMARK } from '../brand/Logo';
import { isAllPostBundleHost } from '../brand/hostMode';

export function LoginGate() {
  const { login, register, loading, error, sessionExpired } = useAuth();
  const bundleHost = isAllPostBundleHost();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [accountName, setAccountName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [ssoNotice, setSsoNotice] = useState<string | null>(null);
  const autoTried = useRef(false);

  // Silent SSO (PRD B-1.1): after the first explicit AllPost connection this
  // browser resumes with zero clicks — visit → bounce through AllPost (which
  // auto-approves returning users) → land logged in. Guards: only when a
  // previous link exists (email-only users are never bounced), not after an
  // explicit logout (tab-scoped opt-out), not on error returns (no loops),
  // not when a session already exists (super-admin email login must never be
  // hijacked), not with ?nosso=1 / ?local=1 (escape hatch for super admins
  // on shared browsers), and exactly once per mount (StrictMode-safe).
  // The redirect is delayed ~1.2s with a visible Cancel so a super admin can
  // stay on email login.
  useEffect(() => {
    // Standalone ConvoCX (app.convocx.com / staging) uses its own email +
    // password login — never bounce through AllPost SSO.
    if (!bundleHost) return;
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
    try {
      if (getToken()) return;
      const qs = new URLSearchParams(window.location.search);
      if (qs.get('nosso') === '1' || qs.get('local') === '1') return;
    } catch {
      // ignore parse errors — fall through to SSO
    }
    if (window.location.hash.startsWith('#sso=')) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      void (async () => {
        try {
          const meta = await api.ssoStart('allpost');
          if (cancelled) return;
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
    }, 1200);
    setSsoNotice('AllPost connected on this browser — signing you in…');
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [bundleHost]);

  const cancelAutoSso = () => {
    try {
      window.sessionStorage.setItem('convox_sso_skip_auto', '1');
    } catch {
      // ignore
    }
    autoTried.current = true;
    setSsoNotice(null);
  };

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
            {bundleHost && (
              <Button
                label="Continue with AllPost"
                variant="secondary"
                size="md"
                width="fill"
                isDisabled={loading}
                onClick={() => void handleAllPost()}
                data-testid="login-allpost-sso"
              />
            )}
            {sessionExpired && (
              <Text role="alert" style={{ color: 'var(--color-error)', textAlign: 'center' }} data-testid="login-session-expired">
                Your session expired — please sign in again.
              </Text>
            )}
            {bundleHost && ssoNotice && (
              <Text type="supporting" role="status" style={{ textAlign: 'center' }}>
                {ssoNotice}{' '}
                <button type="button" className="ccx-login__link" onClick={cancelAutoSso}>
                  Cancel — use email instead
                </button>
              </Text>
            )}
            {bundleHost && mode === 'signup' && (
              <Text type="supporting" color="secondary" style={{ textAlign: 'center' }}>
                One account works for everything —{' '}
                <a href="https://app.allpost.co/in/register" style={{ fontWeight: 600 }}>create an AllPost account</a>
                {' '}and your inbox, plan and login come with it. Prefer standalone? Use the form below.
              </Text>
            )}
            {bundleHost && <Divider label="or" />}
            {!bundleHost && mode === 'signup' && (
              <Text type="supporting" color="secondary" style={{ textAlign: 'center' }}>
                Create your ConvoCX workspace — your login, workspace and subscription are managed here.
              </Text>
            )}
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
                      window.location.hash = '#/forgot-password';
                    }}
                  >
                    Forgot password?
                  </button>
                </div>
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