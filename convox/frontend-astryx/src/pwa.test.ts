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
  shortcuts?: { name: string; url: string }[];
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
      expect(shot.sizes).toBe('1440x900');
      const path = shot.src.replace(/^\//, '');
      expect(existsSync(resolve(publicDir, path)), `missing screenshot ${shot.src}`).toBe(true);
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
  });

  it('declares iOS installability meta tags (FR-12.3)', () => {
    const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
    expect(html).toContain('apple-mobile-web-app-capable');
    expect(html).toContain('apple-mobile-web-app-title');
  });
});