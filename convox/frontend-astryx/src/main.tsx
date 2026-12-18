/**
 * ConvoCX — Astryx app entry (CON-832 / CON-845).
 *
 * Registers the convocx brand theme and mounts the branded app.
 * Light is the product default (PRD D8); dark is an opt-in override via
 * the top-nav toggle. The mode is owned in React state and passed to the
 * root <Theme mode> prop — that is what drives both <html data-theme> and
 * the wrapper's color-scheme (which resolves the light-dark() tokens).
 *
 * LayerProvider hosts the toast viewport used by notifications.
 */
import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { Theme, LayerProvider } from '@astryxdesign/core';
import { convocx, CONVOX_DEFAULT_THEME_MODE, registerConvocxTheme } from './theme/convocx';
import { readThemeModePreference, writeThemeModePreference } from './theme/modePreference';
import { initErrorForwarder } from './telemetry/errorForwarder';
import { AuthProvider } from './inbox/auth';
import { App } from './App';
import { applyHostBrandMeta } from './shell/usePageMeta';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
// Brand tokens LAST: our overrides must win over the Astryx core cascade
// (equal specificity resolves by source order). Verified 2026-12-07: with
// tokens first, core atomic classes silently beat .astryx-button overrides.
import './theme/design-tokens.css';

registerConvocxTheme();
initErrorForwarder();
applyHostBrandMeta();

type ThemeMode = 'dark' | 'light';

function ThemeRoot() {
  const [mode, setMode] = useState<ThemeMode>(() => readThemeModePreference() ?? CONVOX_DEFAULT_THEME_MODE);

  const toggleMode = () => {
    setMode((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      writeThemeModePreference(next);
      return next;
    });
  };

  // Runtime workspace appearance (Workspace Settings → Appearance): the
  // workspace can pick a default mode without rebuilding the bundle.
  useEffect(() => {
    const onAppearance = (ev: Event) => {
      const appearance = (ev as CustomEvent<{ defaultMode?: unknown } | null>).detail;
      const next = appearance?.defaultMode;
      // An explicit toggle preference survives refresh and workspace defaults.
      if ((next === 'dark' || next === 'light') && readThemeModePreference() === null) setMode(next);
    };
    window.addEventListener('ccx:workspace-appearance', onAppearance as EventListener);
    return () => window.removeEventListener('ccx:workspace-appearance', onAppearance as EventListener);
  }, []);

  return (
    <Theme theme={convocx} mode={mode}>
      <LayerProvider>
        <AuthProvider>
          <App mode={mode} onToggleMode={toggleMode} />
        </AuthProvider>
      </LayerProvider>
    </Theme>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeRoot />
  </React.StrictMode>,
);