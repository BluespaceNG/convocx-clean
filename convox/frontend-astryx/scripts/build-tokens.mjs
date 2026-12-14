#!/usr/bin/env node
/**
 * build-tokens.mjs — generate src/theme/design-tokens.css and
 * src/theme/design-tokens.json from the single source src/theme/brand.json.
 *
 * Run after editing brand.json:   node scripts/build-tokens.mjs
 * Runs automatically before `npm run build` (prebuild hook) and is guarded
 * by the theme-consistency test so generated files cannot drift.
 *
 * Only brand.json is edited by hand. Everything colour/shape/control related
 * in the generated files comes from here — no raw values anywhere else.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const brand = JSON.parse(readFileSync(path.join(ROOT, 'src', 'theme', 'brand.json'), 'utf8'));

const C = brand.color;
const out = [];

/* ── helpers ──────────────────────────────────────────────────────────── */
const w = (...lines) => out.push(...lines);
/** Two-line declaration list for a property that has a literal fallback and
 *  a color-mix formula (Mixpost pattern: fallback first, formula wins where
 *  supported). */
const pairDecl = (name, fallback, formula) => [`${name}: ${fallback};`, `${name}: ${formula};`];
const pushPair = (arr, name, fallback, formula) => arr.push(...pairDecl(name, fallback, formula));
const entries = (obj) => Object.entries(obj).filter(([k]) => !k.startsWith('$'));
const rule = (sel, body) => {
  w(`${sel} {`);
  for (const line of body) w(`  ${line}`);
  w('}');
  w('');
};

/* ── header ───────────────────────────────────────────────────────────── */
w('/* ============================================================================');
w(`   ConvoCX Design Tokens — v${brand.$meta.version}  (GENERATED — do not edit)`);
w('   Single source of truth: src/theme/brand.json — edit that, then run:');
w('     node scripts/build-tokens.mjs');
w(`   Sources: ${brand.$meta.sources.allpost}`);
w(`            ${brand.$meta.sources.mixpost}`);
w(`   Verified: ${brand.$meta.sources.verified}`);
w('   Values that differ per mode are declared here (light, the product default)');
w('   and overridden in the [data-theme="dark"] block below.');
w('   ========================================================================== */');
w('');

/* ── primitives (shared, mode-independent unless noted) ────────────────── */
const prim = [];
for (const [stop, value] of entries(C.primary)) {
  if (stop.endsWith('Formula')) continue;
  prim.push(`--color-primary-${stop}: ${value};`);
}
prim.push(`--color-primary-hover: ${C.primary.hoverFormula};`);
prim.push(`--color-primary-active: ${C.primary.activeFormula};`);
prim.push('');
prim.push('/* Allpost accent (#84e9f5) — fg pairs text with accent surfaces (Mixpost fg-accent) */');
prim.push(`--color-accent: ${C.accent.base};`);
pushPair(prim, '--color-accent-fg', C.accent.fgLightFallback, C.accent.fgLight);
pushPair(prim, '--color-accent-muted', C.accent.mutedFallback, C.accent.muted);
prim.push(`--color-on-accent: ${C.accent.on};`);
prim.push('');
for (const name of ['success', 'warning', 'danger']) {
  const s = C.status[name];
  prim.push(`--color-${name}: ${s.light};`);
  pushPair(prim, `--color-${name}-hover`, s.hoverFallback, s.hoverFormula);
  pushPair(prim, `--color-${name}-active`, s.activeFallback, s.activeFormula);
  prim.push(`--color-${name}-muted: ${s.mutedFormula};`);
}
prim.push('');
for (const [stop, value] of entries(C.neutrals.light)) {
  prim.push(`--color-neutral-${stop}: ${value};`);
}
prim.push('');
prim.push('/* Channel identity (conversation avatars) */');
for (const [name, value] of entries(C.channel)) {
  prim.push(`--color-channel-${name}: ${value};`);
}
prim.push('');
prim.push('/* Links (Mixpost link blue) */');
prim.push(`--color-link: ${C.link.light};`);
pushPair(prim, '--color-link-hover', C.link.hoverFallback, C.link.hoverFormula);
prim.push('');
prim.push('--brand-white: #ffffff;');
rule(':root', prim);

/* ── semantic: light (product default) ────────────────────────────────── */
const sem = [];
sem.push('/* Surfaces */');
sem.push(`--bg-canvas: ${C.surface.canvas.light};`);
sem.push(`--bg-surface: ${C.surface.surface.light};`);
sem.push(`--bg-surface-raised: ${C.surface.raised.light};`);
pushPair(sem, '--bg-surface-sunken', C.wash.sunken.lightFallback, C.wash.sunken.light);
sem.push(`--bg-overlay: ${C.wash.overlay.light};`);
sem.push('--bg-primary: var(--color-primary-500);');
sem.push('');
sem.push('/* Text */');
sem.push(`--text-primary: ${C.text.light.primary};`);
sem.push(`--text-secondary: ${C.text.light.secondary};`);
sem.push(`--text-muted: ${C.text.light.muted};`);
sem.push(`--text-disabled: ${C.text.light.disabled};`);
sem.push('--text-on-primary: var(--brand-white);');
sem.push(`--text-on-accent: ${C.accent.on};`);
sem.push(`--text-link: ${C.link.light};`);
pushPair(sem, '--text-link-hover', C.link.hoverFallback, C.link.hoverFormula);
sem.push('');
sem.push('/* Borders */');
sem.push(`--border-default: ${C.border.light.default};`);
sem.push(`--border-strong: ${C.border.light.strong};`);
sem.push(`--border-subtle: ${C.border.light.subtle};`);
sem.push('--border-focus: var(--color-primary-500);');
sem.push('--border-primary: var(--color-primary-500);');
sem.push('');
sem.push('/* Interactive / primary */');
sem.push('--interactive-primary: var(--color-primary-500);');
sem.push('--interactive-primary-hover: var(--color-primary-hover);');
sem.push('--interactive-primary-active: var(--color-primary-active);');
sem.push('--interactive-primary-subtle: var(--color-primary-50);');
sem.push('--interactive-primary-subtle-hover: var(--color-primary-100);');
sem.push('');
sem.push('/* Status fills / icons */');
sem.push('--status-success-bg: var(--color-success-muted);');
sem.push('--status-success-fg: var(--color-success-active);');
sem.push('--status-warning-bg: var(--color-warning-muted);');
sem.push('--status-warning-fg: var(--color-warning-active);');
sem.push('--status-danger-bg: var(--color-danger-muted);');
sem.push('--status-danger-fg: var(--color-danger-active);');
sem.push('');
sem.push('/* Avatars */');
sem.push('--avatar-default-bg: var(--color-primary-100);');
sem.push('--avatar-default-fg: var(--color-primary-700);');
sem.push('--avatar-online-ring: var(--color-success);');
sem.push('--avatar-offline-ring: var(--color-neutral-300);');
sem.push('');
sem.push('/* Focus ring (Allpost: primary wash) */');
sem.push('--focus-ring: 0 0 0 3px var(--color-primary-200);');
sem.push('--focus-ring-inset: inset 0 0 0 2px var(--color-primary-400);');
sem.push('');
sem.push('/* Shadows */');
sem.push(`--shadow-xs: ${brand.shadow.xs};`);
sem.push(`--shadow-sm: ${brand.shadow.sm};`);
sem.push(`--shadow-md: ${brand.shadow.md};`);
sem.push(`--shadow-lg: ${brand.shadow.lg};`);
sem.push(`--shadow-xl: ${brand.shadow.xl};`);
pushPair(sem, '--shadow-primary', brand.shadow.primaryFallback, brand.shadow.primary);
pushPair(sem, '--shadow-primary-lg', brand.shadow.primaryLgFallback, brand.shadow.primaryLg);
rule(':root', sem);

/* ── runtime (Astryx) token family — the names components consume ─────── */
const run = [];
run.push('/* Surfaces (Astryx runtime names — same values as the semantic set above) */');
run.push(`--color-background-body: ${C.surface.canvas.light};`);
run.push(`--color-background-surface: ${C.surface.surface.light};`);
run.push(`--color-background-card: ${C.surface.surface.light};`);
run.push(`--color-background-popover: ${C.surface.raised.light};`);
pushPair(run, '--color-background-canvas', C.wash.threadCanvas.lightFallback, C.wash.threadCanvas.light);
pushPair(run, '--color-background-muted', C.wash.mutedBg.lightFallback, C.wash.mutedBg.light);
run.push(`--color-background-inverted: ${C.surface.inverted.light};`);
run.push(`--color-background-error-inverted: ${C.status.danger.light};`);
run.push('');
run.push('/* Text + icons */');
run.push(`--color-text-primary: ${C.text.light.primary};`);
run.push(`--color-text-secondary: ${C.text.light.secondary};`);
run.push(`--color-text-disabled: ${C.text.light.disabled};`);
run.push(`--color-icon-primary: ${C.text.light.primary};`);
run.push(`--color-icon-secondary: ${C.text.light.muted};`);
run.push(`--color-icon-disabled: ${C.text.light.disabled};`);
pushPair(run, '--color-text-accent', C.accent.fgLightFallback, C.accent.fgLight);
pushPair(run, '--color-icon-accent', C.accent.fgLightFallback, C.accent.fgLight);
run.push('');
run.push('/* Borders, tracks, overlays */');
run.push(`--color-border: ${C.border.light.default};`);
run.push(`--color-border-emphasized: ${C.border.light.strong};`);
run.push(`--color-skeleton: ${C.wash.skeleton.light};`);
run.push(`--color-track: ${C.wash.track.light};`);
run.push(`--color-overlay: ${C.wash.overlay.light};`);
run.push('--color-overlay-hover: color-mix(in srgb, var(--color-primary-500) 6%, transparent);');
run.push('--color-overlay-pressed: color-mix(in srgb, var(--color-primary-500) 12%, transparent);');
run.push(`--color-neutral: ${C.wash.navActive.light};`);
run.push(`--color-tint-hover: ${C.surface.inverted.light};`);
run.push('--color-shadow: rgba(0, 0, 0, 0.08);');
run.push('');
run.push('/* Semantic status (runtime names — alias the primitive tokens) */');
run.push('--color-success-muted: var(--color-success-muted);');
run.push('--color-on-success: var(--brand-white);');
run.push('--color-warning-muted: var(--color-warning-muted);');
run.push('--color-on-warning: var(--brand-white);');
run.push('--color-error: var(--color-danger);');
run.push('--color-error-muted: var(--color-danger-muted);');
run.push('--color-on-error: var(--brand-white);');
run.push('');
run.push('/* Accent runtime extras */');
run.push('--color-accent-strong: var(--color-primary-600);');
rule(':root', run);

/* ── typography / spacing / radii / motion / z / layout statics ───────── */
const stat = [];
stat.push(`--font-sans: "${brand.typography.sans}", ${brand.typography.sansFallback};`);
stat.push(`--font-mono: "${brand.typography.mono}", ${brand.typography.monoFallback};`);
stat.push('');
for (const [name, weight] of entries(brand.typography.weights)) {
  stat.push(`--font-weight-${name}: ${weight};`);
}
stat.push('');
/* Type scale (structural, ratio 1.125 base 16 — see brand.typography) */
stat.push('--text-xs: 12px;  --text-xs--lh: 1.33;');
stat.push('--text-sm: 14px;  --text-sm--lh: 1.43;');
stat.push('--text-base: 16px;  --text-base--lh: 1.5;');
stat.push('--text-md: 18px;  --text-md--lh: 1.45;');
stat.push('--text-lg: 20px;  --text-lg--lh: 1.4;');
stat.push('--text-xl: 24px;  --text-xl--lh: 1.33;');
stat.push('--text-2xl: 30px;  --text-2xl--lh: 1.27;');
stat.push('--text-3xl: 36px;  --text-3xl--lh: 1.22;');
stat.push('--text-4xl: 48px;  --text-4xl--lh: 1.15;');
stat.push('--text-display: 60px;  --text-display--lh: 1.1;');
stat.push('');
stat.push('--heading-family: var(--font-sans);');
stat.push('--heading-weight: var(--font-weight-semibold);');
stat.push('--body-family: var(--font-sans);');
stat.push('--body-weight: var(--font-weight-regular);');
stat.push('--label-weight: var(--font-weight-medium);');
stat.push('');
stat.push('/* Spacing (4px base grid) */');
const spaceNames = ['0', '1', '2', '3', '4', '5', '6', '8', '10', '12', '16', '20', '24'];
brand.layout.space.forEach((value, i) => stat.push(`--space-${spaceNames[i]}: ${value};`));
for (const [name, value] of entries(brand.layout.spaceExtra)) {
  stat.push(`--space-${name}: ${value};`);
}
stat.push('');
stat.push('/* Layout (Allpost chrome: sidebar 240px = .aside, bars 52px = h-nav) */');
stat.push(`--sidebar-width: ${brand.layout.sidebarWidth};`);
stat.push(`--sidebar-collapsed: ${brand.layout.sidebarCollapsed};`);
stat.push(`--spacing-nav: ${brand.layout.navHeight};`);
stat.push(`--conversation-list-width: ${brand.layout.conversationListWidth};`);
stat.push(`--app-max-width: ${brand.layout.appMaxWidth};`);
stat.push('--content-padding: var(--space-6);');
stat.push(`--avatar-md: ${brand.layout.avatarMd};`);
stat.push(`--composer-height: ${brand.layout.composerHeight};`);
stat.push(`--message-header-height: ${brand.layout.messageHeaderHeight};`);
for (const [name, value] of entries(brand.layout.containers)) {
  stat.push(`--container-${name}: ${value};`);
}
stat.push('');
stat.push('/* Radii (Allpost live: sharp controls) */');
for (const [name, value] of entries(brand.radius)) {
  stat.push(`--radius-${name}: ${value};`);
}
stat.push('');
/* Motion */
for (const [name, value] of entries(brand.motion)) {
  if (name.startsWith('ease')) {
    stat.push(`--ease-${name.slice(4).toLowerCase()}: ${value};`);
  } else {
    stat.push(`--duration-${name}: ${value};`);
  }
}
stat.push('');
stat.push('/* Z-index */');
for (const [name, value] of entries(brand.zIndex)) {
  stat.push(`--z-${name}: ${value};`);
}
stat.push('');
stat.push('--transition-base: var(--duration-quick) var(--ease-standard);');
stat.push(`--control-height-sm: ${brand.layout.controlHeight.sm};`);
stat.push(`--control-height-md: ${brand.layout.controlHeight.md};`);
stat.push(`--control-height-lg: ${brand.layout.controlHeight.lg};`);
stat.push('--interactive-cursor-disabled: not-allowed;');
rule(':root', stat);

/* ── dark theme ───────────────────────────────────────────────────────── */
const dark = [];
dark.push('/* Surfaces */');
dark.push(`--bg-canvas: ${C.surface.canvas.dark};`);
dark.push(`--bg-surface: ${C.surface.surface.dark};`);
dark.push(`--bg-surface-raised: ${C.surface.raised.dark};`);
pushPair(dark, '--bg-surface-sunken', C.wash.sunken.darkFallback, C.wash.sunken.dark);
dark.push(`--bg-overlay: ${C.wash.overlay.dark};`);
dark.push('--bg-primary: var(--color-primary-500);');
dark.push('');
dark.push('/* Text */');
dark.push(`--text-primary: ${C.text.dark.primary};`);
dark.push(`--text-secondary: ${C.text.dark.secondary};`);
dark.push(`--text-muted: ${C.text.dark.muted};`);
dark.push(`--text-disabled: ${C.text.dark.disabled};`);
dark.push('--text-on-primary: var(--brand-white);');
dark.push(`--text-on-accent: ${C.accent.on};`);
dark.push(`--text-link: ${C.link.dark};`);
pushPair(dark, '--text-link-hover', C.link.hoverDarkFallback, C.link.hoverDarkFormula);
dark.push('');
dark.push('/* Borders */');
dark.push(`--border-default: ${C.border.dark.default};`);
dark.push(`--border-strong: ${C.border.dark.strong};`);
dark.push(`--border-subtle: ${C.border.dark.subtle};`);
dark.push('--border-focus: var(--color-primary-400);');
dark.push('--border-primary: var(--color-primary-500);');
dark.push('');
dark.push('/* Interactive primary — hover lighter on dark */');
dark.push('--interactive-primary: var(--color-primary-500);');
dark.push('--interactive-primary-hover: var(--color-primary-400);');
dark.push('--interactive-primary-active: var(--color-primary-300);');
dark.push('--interactive-primary-subtle: color-mix(in srgb, var(--color-primary-500) 16%, transparent);');
dark.push('--interactive-primary-subtle-hover: color-mix(in srgb, var(--color-primary-500) 24%, transparent);');
dark.push('');
dark.push('/* Status — dark fg uses Mixpost dark shades */');
dark.push(`--color-success: ${C.status.success.dark};`);
dark.push(`--color-warning: ${C.status.warning.dark};`);
dark.push(`--color-danger: ${C.status.danger.dark};`);
dark.push(`--color-fg-danger: ${C.status.danger.fgDark};`);
dark.push('--status-success-bg: var(--color-success-muted);');
dark.push('--status-success-fg: var(--color-success);');
dark.push('--status-warning-bg: var(--color-warning-muted);');
dark.push('--status-warning-fg: var(--color-warning);');
dark.push('--status-danger-bg: var(--color-danger-muted);');
dark.push('--status-danger-fg: var(--color-danger);');
dark.push('');
dark.push('/* Neutrals flip to white-alpha so direct neutral usages stay readable */');
for (const [stop, value] of entries(C.neutrals.dark)) {
  dark.push(`--color-neutral-${stop}: ${value};`);
}
dark.push('');
dark.push('/* Avatars */');
dark.push('--avatar-default-bg: color-mix(in srgb, var(--color-primary-500) 24%, transparent);');
dark.push('--avatar-default-fg: var(--color-primary-300);');
dark.push('');
dark.push('/* Focus ring */');
dark.push('--focus-ring: 0 0 0 3px color-mix(in srgb, var(--color-primary-500) 45%, transparent);');
dark.push('--focus-ring-inset: inset 0 0 0 2px var(--color-primary-400);');
dark.push('');
dark.push('/* Shadows (deeper, softer on dark) */');
dark.push(`--shadow-xs: ${brand.shadow.darkXs};`);
dark.push(`--shadow-sm: ${brand.shadow.darkSm};`);
dark.push(`--shadow-md: ${brand.shadow.darkMd};`);
dark.push(`--shadow-lg: ${brand.shadow.darkLg};`);
dark.push(`--shadow-xl: ${brand.shadow.darkXl};`);
dark.push(`--shadow-primary: 0 8px 20px color-mix(in srgb, var(--color-primary-500) 36%, transparent);`);
dark.push(`--shadow-primary-lg: 0 16px 40px color-mix(in srgb, var(--color-primary-500) 32%, transparent);`);
rule('[data-theme="dark"]', dark);

const darkRun = [];
darkRun.push('/* Surfaces (runtime names) */');
darkRun.push(`--color-background-body: ${C.surface.canvas.dark};`);
darkRun.push(`--color-background-surface: ${C.surface.surface.dark};`);
darkRun.push(`--color-background-card: ${C.surface.surface.dark};`);
darkRun.push(`--color-background-popover: ${C.surface.raised.dark};`);
pushPair(darkRun, '--color-background-canvas', C.wash.threadCanvas.darkFallback, C.wash.threadCanvas.dark);
pushPair(darkRun, '--color-background-muted', C.wash.mutedBg.darkFallback, C.wash.mutedBg.dark);
darkRun.push(`--color-background-inverted: ${C.surface.inverted.dark};`);
darkRun.push(`--color-background-error-inverted: ${C.status.danger.dark};`);
darkRun.push('');
darkRun.push('/* Text + icons */');
darkRun.push(`--color-text-primary: ${C.text.dark.primary};`);
darkRun.push(`--color-text-secondary: ${C.text.dark.secondary};`);
darkRun.push(`--color-text-disabled: ${C.text.dark.disabled};`);
darkRun.push(`--color-icon-primary: ${C.text.dark.primary};`);
darkRun.push(`--color-icon-secondary: ${C.text.dark.muted};`);
darkRun.push(`--color-icon-disabled: ${C.text.dark.disabled};`);
pushPair(darkRun, '--color-text-accent', C.accent.fgDarkFallback, C.accent.fgDark);
pushPair(darkRun, '--color-icon-accent', C.accent.fgDarkFallback, C.accent.fgDark);
darkRun.push('');
darkRun.push('/* Borders, tracks, overlays */');
darkRun.push(`--color-border: ${C.border.dark.default};`);
darkRun.push(`--color-border-emphasized: ${C.border.dark.strong};`);
darkRun.push(`--color-skeleton: ${C.wash.skeleton.dark};`);
darkRun.push(`--color-track: ${C.wash.track.dark};`);
darkRun.push(`--color-overlay: ${C.wash.overlay.dark};`);
darkRun.push('--color-overlay-hover: color-mix(in srgb, var(--color-primary-500) 10%, transparent);');
darkRun.push('--color-overlay-pressed: color-mix(in srgb, var(--color-primary-500) 16%, transparent);');
darkRun.push(`--color-neutral: ${C.wash.navActive.dark};`);
darkRun.push(`--color-tint-hover: ${C.surface.inverted.dark};`);
darkRun.push('--color-shadow: rgba(0, 0, 0, 0.5);');
darkRun.push('');
darkRun.push('/* Semantic status (runtime names — dark fg overrides) */');
darkRun.push('--color-success-muted: var(--color-success-muted);');
darkRun.push('--color-on-success: var(--brand-white);');
darkRun.push('--color-warning-muted: var(--color-warning-muted);');
darkRun.push('--color-on-warning: var(--brand-white);');
darkRun.push('--color-error: var(--color-danger);');
darkRun.push('--color-error-muted: var(--color-danger-muted);');
darkRun.push('--color-on-error: var(--brand-white);');
darkRun.push('');
darkRun.push('/* Accent runtime extras */');
darkRun.push('--color-accent-strong: var(--color-primary-400);');
rule('[data-theme="dark"]', darkRun);

/* ── Buttons: AllPost convention (structural, token-driven) ───────────── */
w('/* ---- Buttons: AllPost convention (Mixpost ButtonCore) ------------------');
w('   The Astryx core fills solid buttons with --color-accent. AllPost fills');
w('   them with the BRAND primary (#1db954) + white text, hover/active via');
w('   color-mix toward black — pin buttons to the interactive-primary token');
w('   so --color-accent stays free for genuine accent surfaces. */');
w('.astryx-button[data-variant="primary"] {');
w('  background-color: var(--interactive-primary, var(--color-primary-500));');
w('  color: var(--brand-white);');
w('}');
w('/* the core paints button icons with --color-icon-primary (ink); AllPost');
w('   renders the icon in the label colour — white on the green fill. The');
w('   !important beats the stylex :not(#\\#) specificity boosters. */');
w('.astryx-button[data-variant="primary"] svg {');
w('  color: var(--brand-white) !important;');
w('}');
w('.astryx-button[data-variant="primary"]:hover {');
w('  background-color: var(--control-primary-hover);');
w('}');
w('.astryx-button[data-variant="primary"]:active {');
w('  background-color: var(--control-primary-active);');
w('}');
w('');
w('/* ---- AllPost control parity (Mixpost live theme) ----------------------');
w('   Values come from brand.control / brand.radius — change them there. */');
const ctrl = [];
ctrl.push(`--control-radius: ${brand.radius.control};`);
ctrl.push(`--control-min-height: ${brand.control.minHeight};`);
ctrl.push(`--control-button-padding: ${brand.control.buttonPadding};`);
ctrl.push(`--control-input-padding-x: ${brand.control.inputPaddingX};`);
ctrl.push(`--control-font-size: ${brand.control.fontSize};`);
ctrl.push(`--control-font-weight: ${brand.control.fontWeight};`);
ctrl.push(`--control-transition: ${brand.control.transition};`);
ctrl.push('--control-primary-hover: var(--color-primary-hover);');
ctrl.push('--control-primary-active: var(--color-primary-active);');
ctrl.push(`--control-nav-hover: ${C.wash.navHover.light};`);
ctrl.push(`--control-nav-active: ${C.wash.navActive.light};`);
rule(':root', ctrl);
w('[data-theme="dark"] {');
w(`  --control-nav-hover: ${C.wash.navHover.dark};`);
w(`  --control-nav-active: ${C.wash.navActive.dark};`);
w('}');
w('');
w('.astryx-button {');
w('  min-height: var(--control-min-height);');
w('  padding: var(--control-button-padding);');
w('  font-size: var(--control-font-size);');
w(`  line-height: ${brand.control.lineHeight};`);
w('  font-weight: var(--control-font-weight);');
w('  border-radius: var(--control-radius);');
w('  transition: background-color var(--control-transition) ease-in-out,');
w('    border-color var(--control-transition) ease-in-out,');
w('    box-shadow var(--control-transition) ease-in-out;');
w('}');

/* ── write CSS ────────────────────────────────────────────────────────── */
const cssPath = path.join(ROOT, 'src', 'theme', 'design-tokens.css');
writeFileSync(cssPath, out.join('\n') + '\n');
console.log(`wrote ${path.relative(ROOT, cssPath)} (${out.length} lines)`);

/* ── design-tokens.json (doc mirror, generated) ───────────────────────── */
const cssText = out.join('\n');
const collect = (re) => {
  const m = {};
  for (const match of cssText.matchAll(re)) m[match[1]] = match[2];
  return m;
};
const pick = (arr, name) => {
  const lines = arr.filter((l) => l.startsWith(`${name}:`));
  // the LAST declaration for a name is the color-mix formula where present
  return lines[lines.length - 1]?.split(': ').slice(1).join(': ').replace(/;$/, '') ?? null;
};
const doc = {
  $meta: {
    ...brand.$meta,
    note: 'GENERATED from src/theme/brand.json by scripts/build-tokens.mjs — do not edit by hand.',
  },
  color: {
    primitive: {
      primary: collect(/--color-primary-(\d+): ([^;]+);/g),
      accent: {
        base: pick(prim, '--color-accent'),
        fgLight: pick(prim, '--color-accent-fg'),
        fgDark: pick(darkRun, '--color-text-accent'),
        muted: pick(prim, '--color-accent-muted'),
        on: pick(prim, '--color-on-accent'),
      },
      status: {
        success: {
          light: pick(prim, '--color-success'),
          dark: pick(dark, '--color-success'),
          muted: pick(prim, '--color-success-muted'),
        },
        warning: {
          light: pick(prim, '--color-warning'),
          dark: pick(dark, '--color-warning'),
          muted: pick(prim, '--color-warning-muted'),
        },
        danger: {
          light: pick(prim, '--color-danger'),
          dark: pick(dark, '--color-danger'),
          muted: pick(prim, '--color-danger-muted'),
        },
      },
      neutral: { light: collect(/--color-neutral-(\d+): ([^;]+);/g) },
      channel: collect(/--color-channel-([a-z]+): ([^;]+);/g),
      link: { light: pick(prim, '--color-link'), dark: pick(dark, '--text-link') },
    },
    semantic: {
      light: {
        bg: { canvas: pick(sem, '--bg-canvas'), surface: pick(sem, '--bg-surface'), raised: pick(sem, '--bg-surface-raised'), sunken: pick(sem, '--bg-surface-sunken'), overlay: pick(sem, '--bg-overlay'), primary: pick(sem, '--bg-primary') },
        text: { primary: pick(sem, '--text-primary'), secondary: pick(sem, '--text-secondary'), muted: pick(sem, '--text-muted'), disabled: pick(sem, '--text-disabled'), onPrimary: pick(sem, '--text-on-primary'), onAccent: pick(sem, '--text-on-accent'), link: pick(sem, '--text-link') },
        border: { default: pick(sem, '--border-default'), strong: pick(sem, '--border-strong'), subtle: pick(sem, '--border-subtle') },
      },
      dark: {
        bg: { canvas: pick(dark, '--bg-canvas'), surface: pick(dark, '--bg-surface'), raised: pick(dark, '--bg-surface-raised'), sunken: pick(dark, '--bg-surface-sunken'), overlay: pick(dark, '--bg-overlay') },
        text: { primary: pick(dark, '--text-primary'), secondary: pick(dark, '--text-secondary'), muted: pick(dark, '--text-muted'), disabled: pick(dark, '--text-disabled'), link: pick(dark, '--text-link') },
        border: { default: pick(dark, '--border-default'), strong: pick(dark, '--border-strong'), subtle: pick(dark, '--border-subtle') },
      },
    },
  },
  typography: brand.typography,
  space: brand.layout.space,
  radius: brand.radius,
  shadow: brand.shadow,
  motion: brand.motion,
  layout: brand.layout,
  zIndex: brand.zIndex,
};
const jsonPath = path.join(ROOT, 'src', 'theme', 'design-tokens.json');
writeFileSync(jsonPath, JSON.stringify(doc, null, 2) + '\n');
console.log(`wrote ${path.relative(ROOT, jsonPath)}`);
