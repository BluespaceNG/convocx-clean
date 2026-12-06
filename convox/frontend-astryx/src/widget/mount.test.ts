// ConvoCX web chat widget — mount smoke test (FR-3.2.1)
// Verifies init() attaches the shadow DOM launcher + pre-chat form and that
// the IIFE registers window.ConvoCXWidget.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { init } from './index';

const SITE_KEY = 'sitekey-12345678';

describe('widget mount (jsdom smoke)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ error: 'not found' }),
    }));
    localStorage.clear();
  });

  afterEach(() => {
    document.getElementById('convocx-widget')?.remove();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('registers the global init entry point', () => {
    expect(typeof (window as unknown as { ConvoCXWidget?: { init: unknown } }).ConvoCXWidget?.init).toBe('function');
  });

  it('attaches a shadow-root launcher and opens a pre-chat form', () => {
    init({ siteKey: SITE_KEY, apiBase: '/api' });

    const host = document.getElementById('convocx-widget');
    expect(host).not.toBeNull();
    const shadow = host?.shadowRoot;
    expect(shadow).not.toBeNull();

    const launcher = shadow?.querySelector('.ccx-launcher');
    expect(launcher).not.toBeNull();

    // Open the window
    (launcher as HTMLElement).click();
    const windowEl = shadow?.querySelector('.ccx-window');
    expect(windowEl?.classList.contains('ccx-hidden')).toBe(false);

    // Pre-chat form fields present
    expect(shadow?.querySelector('#ccx-email')).not.toBeNull();
    expect(shadow?.querySelector('#ccx-name')).not.toBeNull();
  });

  it('does not double-mount when init is called twice', () => {
    init({ siteKey: SITE_KEY });
    init({ siteKey: SITE_KEY });
    expect(document.querySelectorAll('#convocx-widget')).toHaveLength(1);
  });

  it('throws when siteKey is missing', () => {
    expect(() => init({} as never)).toThrow(/siteKey/);
  });
});