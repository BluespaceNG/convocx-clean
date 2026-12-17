import { describe, it, expect, afterEach, vi } from 'vitest';
import { isAllPostBundleHost, brandName, setHostModeForTests } from './hostMode';
import { applyHostBrandMeta } from '../shell/usePageMeta';

describe('host mode + host-aware meta', () => {
  afterEach(() => {
    setHostModeForTests(null);
    vi.restoreAllMocks();
  });

  it('treats only inbox.allpost.co as the AllPost bundle host', () => {
    expect(isAllPostBundleHost('inbox.allpost.co')).toBe(true);
    expect(isAllPostBundleHost('INBOX.ALLPOST.CO:443')).toBe(true);
    expect(isAllPostBundleHost('app.convocx.com')).toBe(false);
    expect(isAllPostBundleHost('staging.convocx.com')).toBe(false);
    expect(isAllPostBundleHost('localhost')).toBe(false);
  });

  it('applies standalone ConvoCX brand + standalone OG image by default', () => {
    setHostModeForTests('app.convocx.com');
    expect(brandName()).toBe('ConvoCX');
    applyHostBrandMeta();
    expect(document.title).toBe('ConvoCX — Every customer message in one inbox');
    expect(document.querySelector('meta[property="og:site_name"]')?.getAttribute('content')).toBe('ConvoCX');
    expect(document.querySelector('meta[property="og:image"]')?.getAttribute('content')).toContain('/screenshots/og-convocx.png');
    expect(document.querySelector('meta[name="twitter:image"]')?.getAttribute('content')).toContain('/screenshots/og-convocx.png');
  });

  it('applies AllPost x ConvoCX brand + bundle OG image on inbox.allpost.co', () => {
    setHostModeForTests('inbox.allpost.co');
    expect(brandName()).toBe('AllPost x ConvoCX');
    applyHostBrandMeta();
    expect(document.title).toBe('AllPost x ConvoCX — Every customer message in one inbox');
    expect(document.querySelector('meta[property="og:site_name"]')?.getAttribute('content')).toBe('AllPost x ConvoCX');
    expect(document.querySelector('meta[property="og:image"]')?.getAttribute('content')).toContain('/screenshots/og-allpost-convocx.png');
    expect(document.querySelector('meta[name="twitter:image"]')?.getAttribute('content')).toContain('/screenshots/og-allpost-convocx.png');
  });
});
