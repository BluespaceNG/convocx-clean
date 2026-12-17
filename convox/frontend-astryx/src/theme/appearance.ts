/**
 * Runtime per-workspace appearance.
 *
 * Workspace admins can pick brand colours, corner radius, density and a default
 * mode in Workspace Settings → Appearance. Values are persisted in
 * workspace_settings.appearance and applied as CSS custom-property overrides on
 * <html> — no rebuild or redeploy is required. Every overridden property is
 * tracked so switching workspaces (or clearing the setting) restores the
 * generated brand tokens exactly.
 */

export type WorkspaceRadius = 'sharp' | 'default' | 'rounded';
export type WorkspaceDensity = 'comfortable' | 'compact';

export interface WorkspaceAppearance {
  primaryColor?: string;
  accentColor?: string;
  radius?: WorkspaceRadius;
  density?: WorkspaceDensity;
  defaultMode?: 'light' | 'dark';
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

/** All CSS custom properties this module may write, so we can clean up. */
export const APPEARANCE_OVERRIDE_PROPS = [
  // primary + accent colour ramps
  '--color-primary-50',
  '--color-primary-100',
  '--color-primary-200',
  '--color-primary-300',
  '--color-primary-400',
  '--color-primary-500',
  '--color-primary-600',
  '--color-primary-700',
  '--color-primary-hover',
  '--color-primary-active',
  '--color-accent',
  '--color-accent-fg',
  '--color-accent-muted',
  '--color-accent-strong',
  '--color-text-accent',
  '--color-icon-accent',
  // radii / controls
  '--control-radius',
  '--radius-control',
  '--radius-sm',
  '--radius-md',
  '--radius-lg',
  '--radius-xl',
  // density
  '--control-min-height',
  '--control-button-padding',
  '--control-input-padding-x',
  '--content-padding',
] as const;

const RADIUS_PRESETS: Record<WorkspaceRadius, Record<string, string>> = {
  sharp: {
    '--control-radius': '0px',
    '--radius-control': '0px',
    '--radius-sm': '0px',
    '--radius-md': '0px',
    '--radius-lg': '0px',
    '--radius-xl': '0px',
  },
  default: {
    '--control-radius': '0px',
    '--radius-control': '0px',
    '--radius-sm': '4px',
    '--radius-md': '6px',
    '--radius-lg': '12px',
    '--radius-xl': '16px',
  },
  rounded: {
    '--control-radius': '10px',
    '--radius-control': '10px',
    '--radius-sm': '8px',
    '--radius-md': '12px',
    '--radius-lg': '16px',
    '--radius-xl': '22px',
  },
};

const DENSITY_PRESETS: Record<WorkspaceDensity, Record<string, string>> = {
  comfortable: {
    '--control-min-height': '36px',
    '--control-button-padding': '6px 16px',
    '--control-input-padding-x': '12px',
    '--content-padding': 'var(--space-6)',
  },
  compact: {
    '--control-min-height': '30px',
    '--control-button-padding': '4px 12px',
    '--control-input-padding-x': '8px',
    '--content-padding': 'var(--space-4)',
  },
};

export function normalizeWorkspaceAppearance(raw: unknown): WorkspaceAppearance {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const a = raw as Record<string, unknown>;
  const out: WorkspaceAppearance = {};
  if (typeof a.primaryColor === 'string' && HEX_RE.test(a.primaryColor)) out.primaryColor = a.primaryColor;
  if (typeof a.accentColor === 'string' && HEX_RE.test(a.accentColor)) out.accentColor = a.accentColor;
  if (a.radius === 'sharp' || a.radius === 'default' || a.radius === 'rounded') out.radius = a.radius;
  if (a.density === 'comfortable' || a.density === 'compact') out.density = a.density;
  if (a.defaultMode === 'light' || a.defaultMode === 'dark') out.defaultMode = a.defaultMode;
  return out;
}

export function clearWorkspaceAppearance(root?: HTMLElement): void {
  const el = root ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (!el) return;
  for (const prop of APPEARANCE_OVERRIDE_PROPS) el.style.removeProperty(prop);
  el.removeAttribute('data-workspace-density');
  el.removeAttribute('data-workspace-radius');
}

/** Apply validated workspace appearance overrides to the document root. */
export function applyWorkspaceAppearance(raw: unknown, root?: HTMLElement): WorkspaceAppearance {
  const el = root ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (!el) return {};
  clearWorkspaceAppearance(el);
  const appearance = normalizeWorkspaceAppearance(raw);

  const set = (prop: string, value: string) => el.style.setProperty(prop, value);

  if (appearance.primaryColor) {
    const c = appearance.primaryColor;
    set('--color-primary-50', `color-mix(in srgb, ${c} 8%, white)`);
    set('--color-primary-100', `color-mix(in srgb, ${c} 16%, white)`);
    set('--color-primary-200', `color-mix(in srgb, ${c} 30%, white)`);
    set('--color-primary-300', `color-mix(in srgb, ${c} 48%, white)`);
    set('--color-primary-400', `color-mix(in srgb, ${c} 75%, white)`);
    set('--color-primary-500', c);
    set('--color-primary-600', `color-mix(in srgb, ${c} 86%, black)`);
    set('--color-primary-700', `color-mix(in srgb, ${c} 72%, black)`);
    set('--color-primary-hover', `color-mix(in srgb, ${c} 85%, black)`);
    set('--color-primary-active', `color-mix(in srgb, ${c} 72%, black)`);
  }

  if (appearance.accentColor) {
    const c = appearance.accentColor;
    set('--color-accent', c);
    set('--color-accent-muted', `color-mix(in srgb, ${c} 20%, transparent)`);
    set('--color-accent-fg', `color-mix(in srgb, ${c} 45%, black)`);
    set('--color-accent-strong', `color-mix(in srgb, ${c} 80%, black)`);
    set('--color-text-accent', `color-mix(in srgb, ${c} 45%, black)`);
    set('--color-icon-accent', `color-mix(in srgb, ${c} 45%, black)`);
  }

  if (appearance.radius) {
    for (const [prop, value] of Object.entries(RADIUS_PRESETS[appearance.radius])) set(prop, value);
    el.setAttribute('data-workspace-radius', appearance.radius);
  }

  if (appearance.density) {
    for (const [prop, value] of Object.entries(DENSITY_PRESETS[appearance.density])) set(prop, value);
    el.setAttribute('data-workspace-density', appearance.density);
  }

  return appearance;
}
