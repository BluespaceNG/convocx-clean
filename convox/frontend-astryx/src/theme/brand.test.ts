/**
 * Theme consistency guard — makes brand.json the single source of truth.
 *
 * If any assertion here fails, someone changed the brand (or the generated
 * files) without running the sync. Fix: edit src/theme/brand.json, then run
 *   node scripts/build-tokens.mjs
 * and commit the regenerated design-tokens.css / design-tokens.json.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import brand from './brand.json';
import { CONVOX_BRAND, convocx } from './convocx';
import { WIDGET_CSS, CHAT_BUBBLE_SVG, CHAT_BUBBLE_SVG_INVERTED } from '../widget/styles';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.join(__dirname, 'design-tokens.css'), 'utf8');
const json = readFileSync(path.join(__dirname, 'design-tokens.json'), 'utf8');

// brand.json is JSON — narrow once, loosely.
const B = brand as unknown as {
  $meta: { version: string };
  color: {
    primary: Record<string, string>;
    accent: { base: string; fgLightFallback: string; fgDarkFallback: string; mutedFallback: string; on: string };
    status: Record<string, Record<string, string>>;
    surface: Record<string, Record<string, string>>;
    link: Record<string, string>;
    channel: Record<string, string>;
  };
};
const C = B.color;

const FORBIDDEN_LEGACY = [
  // old violet identity + old neutral system — must not resurface anywhere
  '#7c5cfc', '#6a3fff', '#f7f7fb', '#fafafc', '#0a0a14', '#f0eef5', '#1a1a2e',
  '#e4e4ee', '#f1f1f7', '#cfd0dc', '#a3a3b5', '#6b6b80', '#c7c5d8', '#8d8da6',
  '#d6c9fb', '#9a7df7', '#b9a3f9', '#22d3ee', '#06b6d4', '#255999',
  // #6b6b80 is allowed: it is the email CHANNEL grey in brand.color.channel.
];

describe('theme consistency (single source: brand.json)', () => {
  it('every literal brand value appears in the generated CSS', () => {
    const literals: string[] = [
      ...Object.entries(C.primary).filter(([k]) => /^[0-9]+$/.test(k)).map(([, v]) => v),
      C.accent.base,
      C.accent.fgLightFallback,
      C.accent.fgDarkFallback,
      C.accent.mutedFallback,
      C.accent.on,
      C.status.success.light, C.status.success.hoverFallback, C.status.success.activeFallback,
      C.status.warning.light, C.status.warning.hoverFallback, C.status.warning.activeFallback,
      C.status.danger.light, C.status.danger.hoverFallback, C.status.danger.activeFallback,
      C.status.success.dark, C.status.warning.dark, C.status.danger.dark, C.status.danger.fgDark,
      ...Object.values(C.surface).flatMap((m) => Object.values(m as Record<string, string>)),
      C.link.light, C.link.hoverFallback, C.link.dark, C.link.hoverDarkFallback,
      ...Object.entries(C.channel).filter(([k]) => !k.startsWith('$')).map(([, v]) => v),
    ];
    const missing = literals.filter((v) => !css.includes(v));
    expect(missing, 'brand literals missing from design-tokens.css').toEqual([]);
  });

  it('the generated CSS carries no legacy (pre-parity) colours', () => {
    // Channel identity colours legitimately reuse some old greys (#6b6b80 = email).
    const channel = new Set(Object.entries((brand as { color: { channel: Record<string, string> } }).color.channel).map(([, v]) => (v as string).toLowerCase()));
    const resurfaced = FORBIDDEN_LEGACY.filter((hex) => css.toLowerCase().includes(hex) && !channel.has(hex.toLowerCase()));
    expect(resurfaced, 'legacy colours resurfaced in design-tokens.css').toEqual([]);
  });

  it('the generated JSON mirror stays in sync with the generated CSS', () => {
    expect(json).toContain(`"version": "${B.$meta.version}"`);
    for (const hex of [C.accent.base, C.primary['500'], C.surface.canvas.light, C.surface.canvas.dark]) {
      expect(json).toContain(hex);
    }
  });

  it('the runtime theme exposes the Allpost accent + canvas', () => {
    expect(convocx.tokens['--color-accent']).toContain(C.accent.base);
    expect(convocx.tokens['--color-background-body']).toContain(C.surface.canvas.light);
    expect(css).toContain('--color-background-canvas');
    expect(CONVOX_BRAND.primary).toBe(C.primary['500']);
  });

  it('the widget bundle is built from brand.json (no hardcoded hexes)', () => {
    expect(WIDGET_CSS).toContain(`--ccx-primary: ${C.primary['500']}`);
    expect(WIDGET_CSS).toContain(`--ccx-canvas: ${C.surface.canvas.light}`);
    // every var fallback value in the widget comes from brand.json, not literals
    for (const legacy of ['#f7f7fb', '#e4e4ee', '#0a0a14', '#6b6b80']) {
      expect(WIDGET_CSS.toLowerCase()).not.toContain(legacy);
    }
    // Logo colours are var-driven from brand.json (--ccx-primary is defined above from C.primary['500']),
    // so a workspace colour customisation recolours the mark; inverted swaps the roles.
    expect(CHAT_BUBBLE_SVG).toContain('stroke:var(--ccx-primary)');
    expect(CHAT_BUBBLE_SVG_INVERTED).toContain('stroke:var(--ccx-surface)');
    expect(CHAT_BUBBLE_SVG_INVERTED).toContain('fill:var(--ccx-primary)');
  });

  it('no raw brand hexes remain in component CSS outside the generated tokens', () => {
    for (const file of ['../inbox/inbox.css', '../shell/shell.css']) {
      const text = readFileSync(path.join(__dirname, file), 'utf8');
      const hexes = text.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
      expect(hexes, `${file} still contains raw hex values`).toEqual([]);
    }
  });
});
