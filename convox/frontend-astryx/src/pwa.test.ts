/**
 * CON-835 — PWA installability + manifest validation tests.
 *
 * A PWA is installable when it ships a valid manifest (name, icons with
 * 192px + 512px, start_url, display), an apple-touch-icon, and a registered
 * service worker with an offline fallback.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

interface ManifestScreenshot {
  src: string;
  sizes: string;
  type: string;
  form_factor?: string;
  label?: string;
}

interface Manifest {
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  display_override?: string[];
  dir?: string;
  orientation?: string;
  lang?: string;
  prefer_related_applications?: boolean;
  icons: ManifestIcon[];
  screenshots?: ManifestScreenshot[];
  shortcuts?: { name: string; url: string; icons?: { src: string; sizes: string; type?: string }[] }[];
  launch_handler?: { client_mode?: string[] };
  protocol_handlers?: { protocol: string; url: string }[];
  share_target?: { action: string; method?: string; params?: Record<string, string> };
  edge_side_panel?: { preferred_width?: number };
  scope_extensions?: { type?: string; origin: string }[];
}

const publicDir = resolve(__dirname, '../public');

function readManifest(): Manifest {
  const raw = readFileSync(resolve(publicDir, 'manifest.webmanifest'), 'utf8');
  return JSON.parse(raw) as Manifest;
}

describe('PWA manifest (CON-835 / PWABuilder)', () => {
  const manifest = readManifest();

  it('is valid JSON with the required installability fields', () => {
    expect(manifest.name).toBeTruthy();
    expect(manifest.short_name).toBeTruthy();
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
  });

  it('declares a display_override so modern browsers can pick a richer mode', () => {
    expect(manifest.display_override).toContain('standalone');
    expect(manifest.display_override).toContain('minimal-ui');
  });

  it('ships PWABuilder-required descriptive fields (dir, orientation, lang, prefer_related_applications)', () => {
    expect(manifest.dir).toBe('ltr');
    expect(manifest.orientation).toBeTruthy();
    expect(manifest.lang).toBe('en');
    expect(manifest.prefer_related_applications).toBe(false);
  });

  it('ships the required icon sizes (192px + 512px, any + maskable)', () => {
    const sizes = manifest.icons.map((i) => i.sizes);
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');

    const purposes = manifest.icons.map((i) => i.purpose);
    expect(purposes).toContain('any');
    expect(purposes).toContain('maskable');

    // Every referenced icon must exist on disk.
    for (const icon of manifest.icons) {
      const path = icon.src.replace(/^\//, '');
      expect(existsSync(resolve(publicDir, path)), `missing icon ${icon.src}`).toBe(true);
    }
  });

  it('ships at least one wide screenshot that exists on disk (store packaging)', () => {
    expect(manifest.screenshots && manifest.screenshots.length).toBeGreaterThan(0);
    for (const shot of manifest.screenshots || []) {
      expect(shot.type).toBe('image/png');
      const path = shot.src.replace(/^\//, '');
      expect(existsSync(resolve(publicDir, path)), `missing screenshot ${shot.src}`).toBe(true);
    }
    expect((manifest.screenshots || []).some((s) => s.form_factor === 'wide' && s.sizes === '1440x900')).toBe(true);
  });

  it('ships a narrow mobile screenshot (PWABuilder HasNarrowScreenshot)', () => {
    const narrow = (manifest.screenshots || []).filter((s) => s.form_factor === 'narrow');
    expect(narrow.length).toBeGreaterThanOrEqual(1);
    expect(narrow[0].sizes).toBe('780x1688');
    expect(existsSync(resolve(publicDir, narrow[0].src.replace(/^\//, '')))).toBe(true);
  });

  it('declares launch_handler, protocol_handlers, share_target, edge_side_panel, scope_extensions (PWABuilder features)', () => {
    expect(manifest.launch_handler?.client_mode).toContain('focus-existing');
    expect(manifest.protocol_handlers?.[0].protocol).toBe('web+convocx');
    expect(manifest.protocol_handlers?.[0].url).toContain('/#/inbox');
    expect(manifest.share_target?.action).toBe('/share-target.html');
    expect(existsSync(resolve(publicDir, 'share-target.html'))).toBe(true);
    expect(manifest.edge_side_panel?.preferred_width).toBe(400);
    const origins = (manifest.scope_extensions || []).map((s) => s.origin);
    expect(origins).toContain('https://inbox.allpost.co');
    expect(origins).toContain('https://app.convocx.com');
    for (const ext of manifest.scope_extensions || []) {
      expect(ext.type).toBe('origin');
    }
    // Scope Extensions only take effect when each associated origin serves
    // /.well-known/web-app-origin-association naming this app's ids. The same
    // static file ships on every bundle host, so it lists all origins' ids.
    const assocPath = resolve(publicDir, '.well-known/web-app-origin-association');
    expect(existsSync(assocPath)).toBe(true);
    const assoc = JSON.parse(readFileSync(assocPath, 'utf8')) as Record<string, { scope?: string }>;
    for (const origin of origins) {
      expect(assoc[`${origin}/`]?.scope).toBe('/');
    }
  });

  it('declares shortcut icon types matching their PNG files (PWABuilder ShortcutIconTypesAreValid)', () => {
    for (const sc of manifest.shortcuts || []) {
      for (const ic of sc.icons || []) {
        expect(ic.type).toBe('image/png');
        expect(existsSync(resolve(publicDir, ic.src.replace(/^\//, '')))).toBe(true);
      }
    }
  });

  it('defines at least one shortcut with a reachable URL', () => {
    expect(manifest.shortcuts && manifest.shortcuts.length).toBeGreaterThan(0);
    expect(manifest.shortcuts?.[0].url).toBe('/');
  });

  it('references an existing apple-touch-icon', () => {
    expect(existsSync(resolve(publicDir, 'icons/icon-192.png'))).toBe(true);
  });
});

describe('PWA service worker (CON-835)', () => {
  it('exists and never caches API traffic', () => {
    const sw = readFileSync(resolve(publicDir, 'sw.js'), 'utf8');
    expect(sw).toContain('/api/');
    expect(sw).toContain("request.method !== 'GET'");
    expect(sw).toContain("self.skipWaiting()");
  });

  it('ships an offline fallback page referenced by the service worker', () => {
    const sw = readFileSync(resolve(publicDir, 'sw.js'), 'utf8');
    expect(sw).toContain('/offline.html');
    expect(existsSync(resolve(publicDir, 'offline.html'))).toBe(true);
  });

  it('registers the service worker from index.html', () => {
    const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
    expect(html).toContain("navigator.serviceWorker.register('/sw.js')");
    // Background / Periodic Sync registration alongside the SW register call.
    expect(html).toContain("'convox-sync'");
    expect(html).toContain('periodic-background-sync');
    expect(html).toContain("'convox-inbox'");
  });

  it('handles periodic sync, background sync and push in the service worker', () => {
    const sw = readFileSync(resolve(publicDir, 'sw.js'), 'utf8');
    expect(sw).toContain("self.addEventListener('periodicsync'");
    expect(sw).toContain("'convox-inbox'");
    expect(sw).toContain("self.addEventListener('sync'");
    expect(sw).toContain("'convox-sync'");
    expect(sw).toContain("self.addEventListener('push'");
    expect(sw).toContain('showNotification');
    expect(sw).toContain("self.addEventListener('notificationclick'");
  });

  it('declares iOS installability meta tags (FR-12.3)', () => {
    const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
    expect(html).toContain('apple-mobile-web-app-capable');
    expect(html).toContain('apple-mobile-web-app-title');
  });
});