/**
 * ConvoCX — Astryx app root (CON-845, shell CON-853).
 * Gates on auth: shows the branded login when there is no session, then mounts
 * the full app shell (side nav + 3-column workspace + routed FR-12.5 pages).
 * Light is the product default (PRD D8); dark is an opt-in override via the
 * top-nav toggle (owned in ThemeRoot).
 */
import { useEffect, useState } from 'react';
import { useAuth } from './inbox/auth';
import { LoginGate } from './inbox/LoginGate';
import { Shell } from './shell/AppShell';
import { CsatSurveyPage } from './shell/pages/CsatSurveyPage';
import { PublicBookingPage } from './shell/pages/PublicBookingPage';
import { JoinPage, ForgotPasswordPage, ResetPasswordPage } from './shell/pages/PublicAuthPages';
import type { ThemeMode } from './inbox/InboxPage';

export type { ThemeMode };

interface AppProps {
  mode: ThemeMode;
  onToggleMode: () => void;
}

export function App({ mode, onToggleMode }: AppProps) {
  const { token } = useAuth();

  // Public auth pages (ported from the retired legacy app) — no session needed:
  // team invite join, forgot/reset password. Hash query carries the token.
  // Reactive: in-app navigation (e.g. LoginGate "Forgot password?") must
  // re-render without a full page load.
  const [hash, setHash] = useState(() => window.location.hash ?? '');
  useEffect(() => {
    const onChange = () => setHash(window.location.hash ?? '');
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const joinMatch = /^#\/join\?token=([^&]+)/.exec(hash);
  if (joinMatch) {
    return <JoinPage token={decodeURIComponent(joinMatch[1])} />;
  }
  if (/^#\/forgot-password/.test(hash)) {
    return <ForgotPasswordPage />;
  }
  const resetMatch = /^#\/reset-password\?token=([^&]+)/.exec(hash);
  if (resetMatch) {
    return <ResetPasswordPage token={decodeURIComponent(resetMatch[1])} />;
  }

  // Public CSAT survey (customer-facing link from the resolve flow) — no auth.
  const csatMatch = /^#\/csat\/([0-9a-fA-F-]{10,})$/.exec(hash);
  if (csatMatch) {
    return <CsatSurveyPage conversationId={csatMatch[1]} />;
  }

  // Public Growth booking link (customer books on an agent's calendar) — no auth.
  const bookingMatch = /^#\/book\/([A-Za-z0-9_-]{10,160})/.exec(hash);
  if (bookingMatch) {
    return <PublicBookingPage token={bookingMatch[1]} />;
  }

  if (!token) {
    return <LoginGate />;
  }

  return <Shell mode={mode} onToggleMode={onToggleMode} />;
}