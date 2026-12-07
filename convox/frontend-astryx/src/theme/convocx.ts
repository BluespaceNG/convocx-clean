/**
 * ConvoCX Astryx theme — registered convocx brand theme.
 *
 * ALL brand values come from src/theme/brand.json (the single source of
 * truth; the design-tokens.css shipped to the browser is generated from the
 * same file by scripts/build-tokens.mjs). No colour literals live here —
 * to change the look, edit brand.json and run the sync script.
 *
 *  - Brand primary  : Allpost live theme (#1db954 ramp)
 *  - Accent         : Allpost --color-accent #84e9f5 (Mixpost fg-accent pairing)
 *  - Light is the product default (PRD D8); dark is an opt-in override.
 *  - Token mapping follows CONVOX_ASTRYX_INTEGRATION.md §3.
 *
 * NOTE: The integration guide's snippet uses `createTheme(...)`. The public
 * @astryxdesign/core API ships `defineTheme(...)` + `registerTheme(...)` —
 * the same flat token-map theme object the guide describes, under the real
 * names. We export `convocxTheme` (defined) and `registerConvocxTheme()`
 * (registered), plus `convocx` as the canonical token object for consumers.
 */
import { defineTheme, registerTheme, type TokenValue } from '@astryxdesign/core/theme';
import brand from './brand.json';

/** Per-mode token value helper: [light, dark] tuple → light-dark() */
const mode = (light: TokenValue, dark: TokenValue): TokenValue => [light, dark] as TokenValue;

const C = brand.color as BrandColors;
const T = brand.typography;

/** brand.json, typed for the fields this module consumes. */
interface BrandColors {
  primary: Record<string, string> & { hoverFormula: string; activeFormula: string };
  accent: {
    base: string; fgLight: string; fgLightFallback: string;
    fgDark: string; fgDarkFallback: string; muted: string; on: string;
  };
  status: Record<'success' | 'warning' | 'danger', {
    light: string; dark: string; mutedFormula: string;
    hoverFormula: string; hoverFallback: string;
    activeFormula: string; activeFallback: string; fgDark?: string;
  }>;
  neutrals: { light: Record<string, string>; dark: Record<string, string> };
  surface: Record<'canvas' | 'surface' | 'raised' | 'inverted', { light: string; dark: string }>;
  text: { light: Record<string, string>; dark: Record<string, string> };
  border: { light: Record<string, string>; dark: Record<string, string> };
  wash: Record<string, any>;
  link: Record<string, string>;
  channel: Record<string, string>;
}

/** Canonical brand constants for TS consumers (widget, tests). */
export const CONVOX_BRAND = {
  primary: C.primary['500'],
  primaryHover: C.primary['600'],
  primaryOnDarkHover: C.primary['400'],
  accent: C.accent.base,
  canvasLight: C.surface.canvas.light,
  canvasDark: C.surface.canvas.dark,
  surfaceLight: C.surface.surface.light,
  surfaceDark: C.surface.surface.dark,
  surfaceRaisedLight: C.surface.raised.light,
  surfaceRaisedDark: C.surface.raised.dark,
  borderLight: C.border.light.default,
  borderDark: C.border.dark.default,
  textLight: C.text.light.primary,
  textDark: C.text.dark.primary,
  textMutedLight: C.text.light.muted,
  textMutedDark: C.text.dark.muted,
  textLinkLight: C.link.light,
  textLinkDark: C.link.dark,
  success: C.status.success.light,
  warning: C.status.warning.light,
  danger: C.status.danger.light,
  channel: { ...C.channel },
} as const;

export const convocx = defineTheme({
  name: 'convocx',
  // Brand typography: Inter is the sole family (loaded in index.html).
  typography: {
    scale: { base: T.scaleBase, ratio: T.scaleRatio },
    body: {
      family: T.sans,
      fallbacks: T.sansFallback,
      weight: 'normal',
    },
    heading: {
      family: T.sans,
      fallbacks: T.sansFallback,
      weight: 'semibold',
      weights: { 1: 'bold', 2: 'bold', 3: 'bold' },
    },
    code: {
      family: T.mono,
      fallbacks: T.monoFallback,
    },
  },
  // 4px base grid (1:1 with design-tokens.css --space-*).
  radius: { base: 4, multiplier: 1 },
  // Brand motion: quick/standard default (design-tokens.css --duration-*).
  motion: { fast: 100, medium: 200, slow: 300, ratio: 0.75 },
  tokens: {
    // Allpost accent (#84e9f5) + Mixpost fg-accent pairing, both modes.
    '--color-accent': mode(C.accent.base, C.accent.base),
    '--color-accent-muted': mode(C.accent.muted, C.accent.muted),
    '--color-on-accent': mode(C.accent.on, C.accent.on),
    '--color-text-accent': mode(C.accent.fgLight, C.accent.fgDark),
    '--color-icon-accent': mode(C.accent.fgLight, C.accent.fgDark),

    // Surfaces — light default, dark override.
    '--color-background-body': mode(C.surface.canvas.light, C.surface.canvas.dark),
    '--color-background-surface': mode(C.surface.surface.light, C.surface.surface.dark),
    '--color-background-card': mode(C.surface.surface.light, C.surface.surface.dark),
    '--color-background-popover': mode(C.surface.raised.light, C.surface.raised.dark),
    // Thread canvas = Mixpost container-neutral-solid (2.5% black over canvas).
    '--color-background-muted': mode(C.wash.mutedBg.light, C.wash.mutedBg.dark),
    '--color-background-inverted': mode(C.surface.inverted.light, C.surface.inverted.dark),
    '--color-background-error-inverted': mode(C.status.danger.light, C.status.danger.dark),

    // Text.
    '--color-text-primary': mode(C.text.light.primary, C.text.dark.primary),
    '--color-text-secondary': mode(C.text.light.secondary, C.text.dark.secondary),
    '--color-text-disabled': mode(C.text.light.disabled, C.text.dark.disabled),
    '--color-icon-primary': mode(C.text.light.primary, C.text.dark.primary),
    '--color-icon-secondary': mode(C.text.light.muted, C.text.dark.muted),
    '--color-icon-disabled': mode(C.text.light.disabled, C.text.dark.disabled),

    // Borders.
    '--color-border': mode(C.border.light.default, C.border.dark.default),
    '--color-border-emphasized': mode(C.border.light.strong, C.border.dark.strong),
    '--color-skeleton': mode(C.wash.skeleton.light, C.wash.skeleton.dark),
    '--color-track': mode(C.wash.track.light, C.wash.track.dark),

    // Overlays.
    '--color-overlay': mode(C.wash.overlay.light, C.wash.overlay.dark),
    '--color-overlay-hover': mode('color-mix(in srgb, var(--color-primary-500) 6%, transparent)', 'color-mix(in srgb, var(--color-primary-500) 10%, transparent)'),
    '--color-overlay-pressed': mode('color-mix(in srgb, var(--color-primary-500) 12%, transparent)', 'color-mix(in srgb, var(--color-primary-500) 16%, transparent)'),
    '--color-neutral': mode(C.wash.navActive.light, C.wash.navActive.dark),
    '--color-tint-hover': mode(C.surface.inverted.light, C.surface.inverted.dark),
    '--color-shadow': mode('rgba(0, 0, 0, 0.08)', 'rgba(0, 0, 0, 0.5)'),

    // Semantic status (Mixpost values; dark uses Mixpost dark fg).
    '--color-success': mode(C.status.success.light, C.status.success.dark),
    '--color-success-muted': mode(C.status.success.mutedFormula, C.status.success.mutedFormula),
    '--color-on-success': mode('#ffffff', '#ffffff'),
    '--color-warning': mode(C.status.warning.light, C.status.warning.dark),
    '--color-warning-muted': mode(C.status.warning.mutedFormula, C.status.warning.mutedFormula),
    '--color-on-warning': mode('#ffffff', '#ffffff'),
    '--color-error': mode(C.status.danger.light, C.status.danger.dark),
    '--color-error-muted': mode(C.status.danger.mutedFormula, C.status.danger.mutedFormula),
    '--color-on-error': mode('#ffffff', '#ffffff'),
  },
  // NOTE: --color-background-canvas (thread wash) and --color-accent-strong
  // are ConvoCX-local names defined in the GENERATED design-tokens.css —
  // Astryx's TokenName union doesn't know them, so they ship via CSS only.
  // Channel identity (reserved — never generic UI accents). These are
  // ConvoCX-local custom-property names, declared via localTokens.
  localTokens: Object.fromEntries(
    Object.entries(C.channel)
      .filter(([name]) => !name.startsWith('$'))
      .map(([name, value]) => [`--color-channel-${name}`, value]),
  ) as Record<string, string>,
});

/** Register convocx under its stable name (SSR-safe resolvers + preview). */
export function registerConvocxTheme(): void {
  registerTheme(convocx);
}

/** Default product mode: light (PRD D8). Dark is the opt-in override. */
export const CONVOX_DEFAULT_THEME_MODE = 'light' as const;
