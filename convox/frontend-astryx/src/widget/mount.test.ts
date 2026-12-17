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

  it('shows standalone Powered by ConvoCX with the Chat Bubble logo and a two-line composer', () => {
    init({ siteKey: SITE_KEY, apiBase: 'https://app.convocx.com/api' });
    const shadow = document.getElementById('convocx-widget')?.shadowRoot;
    const link = shadow?.querySelector('.ccx-powered a') as HTMLAnchorElement | null;
    expect(link?.getAttribute('href')).toBe('https://allpost.co');
    expect(link?.textContent).toContain('ConvoCX');
    const brandLinks = [...(shadow?.querySelectorAll('.ccx-powered a') ?? [])] as HTMLAnchorElement[];
    expect(brandLinks).toHaveLength(1);
    expect(shadow?.querySelector('.ccx-powered')?.textContent).not.toContain('AllPost');
    expect(shadow?.querySelector('.ccx-powered__logo--mark svg')).not.toBeNull();
    expect(shadow?.querySelector('.ccx-composer textarea')?.getAttribute('rows')).toBe('2');
  });

  it('keeps the AllPost × ConvoCX co-brand on the inbox.allpost.co bundle host', () => {
    init({ siteKey: SITE_KEY, apiBase: 'https://inbox.allpost.co/api' });
    const shadow = document.getElementById('convocx-widget')?.shadowRoot;
    const brandLinks = [...(shadow?.querySelectorAll('.ccx-powered a') ?? [])] as HTMLAnchorElement[];
    expect(brandLinks).toHaveLength(2);
    expect(brandLinks.every((a) => a.getAttribute('href') === 'https://allpost.co')).toBe(true);
    expect(brandLinks[0]?.textContent).toContain('AllPost');
    expect(shadow?.querySelector('.ccx-powered img')?.getAttribute('src')).toContain('data:image/png;base64,');
  });

  it('places the launcher on the left when position=left', () => {
    init({ siteKey: SITE_KEY, apiBase: '/api', position: 'left' });
    const shadow = document.getElementById('convocx-widget')?.shadowRoot;
    expect(shadow?.querySelector('.ccx-root.ccx-left')).not.toBeNull();
  });

  it('renders business-custom pre-chat fields from config', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        config: {
          enabled: true,
          name: 'Acme',
          greeting: 'Hi',
          primaryColor: '#1db954',
          chatBubble: '',
          siteKey: SITE_KEY,
          title: 'Acme Support',
          preChat: {
            enabled: true,
            fields: [
              { key: 'name', label: 'Your name', required: false },
              { key: 'email', label: 'Email address', required: true },
              { key: 'customer_id', label: 'Customer ID', required: true, type: 'text' },
            ],
          },
        },
      }),
    }));
    init({ siteKey: SITE_KEY, apiBase: '/api' });
    await new Promise((r) => setTimeout(r, 50));
    const shadow = document.getElementById('convocx-widget')?.shadowRoot;
    (shadow?.querySelector('.ccx-launcher') as HTMLElement).click();
    expect(shadow?.querySelector('#ccx-customer_id')).not.toBeNull();
    expect(shadow?.querySelector('#ccx-email')).not.toBeNull();
  });

  it('aligns visitor bubbles right and agent bubbles left (CSS classes)', async () => {
    const { WIDGET_CSS } = await import('./styles');
    expect(WIDGET_CSS).toContain('.ccx-msg.out');
    expect(WIDGET_CSS).toContain('align-self: flex-end');
    expect(WIDGET_CSS).toContain('.ccx-msg.in');
    expect(WIDGET_CSS).toContain('align-self: flex-start');
  });

  it('shows the greeting as header subtitle (not the title again)', async () => {
    init({ siteKey: SITE_KEY, apiBase: '/api', title: 'Acme Support', greeting: 'Hello there, how can we help?' });
    const shadow = document.getElementById('convocx-widget')?.shadowRoot;
    expect(shadow?.querySelector('.ccx-header-title')?.textContent).toBe('Acme Support');
    expect(shadow?.querySelector('.ccx-header-sub')?.textContent).toBe('Hello there, how can we help?');
  });

  it('swaps logo colours for the inverted variant', () => {
    init({ siteKey: SITE_KEY, apiBase: '/api', logoVariant: 'inverted' });
    const shadow = document.getElementById('convocx-widget')?.shadowRoot;
    const logoHtml = shadow?.querySelector('.ccx-logo')?.innerHTML ?? '';
    expect(logoHtml).toContain('stroke:var(--ccx-surface)');
    expect(logoHtml).toContain('fill:var(--ccx-primary)');
  });

  it('keeps the composer hidden until the required pre-chat form is submitted', () => {
    init({ siteKey: SITE_KEY, apiBase: '/api' });
    const shadow = document.getElementById('convocx-widget')?.shadowRoot;
    (shadow?.querySelector('.ccx-launcher') as HTMLElement).click();
    const composer = shadow?.querySelector('.ccx-composer') as HTMLElement;
    expect(composer.classList.contains('ccx-hidden')).toBe(true);
    expect(shadow?.querySelector('.ccx-prechat')).not.toBeNull();
    const email = shadow?.querySelector('#ccx-email') as HTMLInputElement;
    const name = shadow?.querySelector('#ccx-name') as HTMLInputElement;
    email.value = 'jane@example.com';
    name.value = 'Jane Doe';
    const form = shadow?.querySelector('.ccx-prechat') as HTMLFormElement;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(composer.classList.contains('ccx-hidden')).toBe(false);
  });

  it('restores a pre-chat session that is missing required fields back to the form', async () => {
    localStorage.setItem(`convocx-widget:${SITE_KEY}`, JSON.stringify({
      conversationId: 'c-old', visitorToken: 'tok-old', visitor: { name: 'Old Visitor' },
    }));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        config: {
          enabled: true, name: 'Acme', greeting: 'Hi', primaryColor: '#1db954', chatBubble: '',
          siteKey: SITE_KEY,
          preChat: {
            enabled: true,
            fields: [
              { key: 'name', label: 'Your name', required: true },
              { key: 'email', label: 'Email address', required: true },
            ],
          },
        },
      }),
    }));
    init({ siteKey: SITE_KEY, apiBase: '/api' });
    await new Promise((r) => setTimeout(r, 50));
    const shadow = document.getElementById('convocx-widget')?.shadowRoot;
    (shadow?.querySelector('.ccx-launcher') as HTMLElement).click();
    expect(shadow?.querySelector('.ccx-prechat')).not.toBeNull();
    expect(shadow?.querySelector('.ccx-composer')?.classList.contains('ccx-hidden')).toBe(true);
    expect((shadow?.querySelector('#ccx-name') as HTMLInputElement).value).toBe('Old Visitor');
  });

  it('inverted logo paints the body and all three dots with the bubble background colour', async () => {
    const { CHAT_BUBBLE_SVG_INVERTED, CHAT_BUBBLE_SVG } = await import('./styles');
    const invertedPrimaryFills = CHAT_BUBBLE_SVG_INVERTED.match(/fill:var\(--ccx-primary\)/g) ?? [];
    const invertedSurfaceFills = CHAT_BUBBLE_SVG_INVERTED.match(/fill:var\(--ccx-surface\)/g) ?? [];
    expect(invertedPrimaryFills).toHaveLength(4);
    expect(invertedSurfaceFills).toHaveLength(0);
    expect(CHAT_BUBBLE_SVG_INVERTED).toContain('stroke:var(--ccx-surface)');
    expect(CHAT_BUBBLE_SVG.match(/fill:var\(--ccx-primary\)/g) ?? []).toHaveLength(0);
  });

  it('shows unread badge for agent replies while closed and renders polled attachments', async () => {
    localStorage.setItem(`convocx-widget:${SITE_KEY}`, JSON.stringify({
      conversationId: 'c-1', visitorToken: 'tok-1', visitor: { email: 'jane@example.com' },
    }));
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/widget/config')) {
        return {
          ok: true, status: 200,
          json: async () => ({
            config: {
              enabled: true, name: 'Acme', greeting: 'Hi', primaryColor: '#1db954', chatBubble: '',
              siteKey: SITE_KEY, title: 'Acme',
              preChat: { enabled: true, fields: [{ key: 'email', label: 'Email address', required: true }] },
            },
          }),
        } as Response;
      }
      if (url.includes('/widget/conversation')) {
        return {
          ok: true, status: 200,
          json: async () => ({
            status: 'open',
            options: { allowAttachments: true, allowScreenShare: false },
            messages: [
              { id: 'agent-m1', direction: 'in', body: 'Here is your invoice', at: new Date().toISOString(), attachments: [{ name: 'invoice.pdf', fileType: 'file', dataUrl: '/api/attachments/invoice.pdf' }] },
            ],
          }),
        } as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    }));
    init({ siteKey: SITE_KEY, apiBase: '/api' });
    await new Promise((r) => setTimeout(r, 80));
    const shadow = document.getElementById('convocx-widget')?.shadowRoot;
    const badge = shadow?.querySelector('.ccx-badge') as HTMLElement;
    expect(badge.classList.contains('ccx-hidden')).toBe(false);
    expect(badge.textContent).toBe('1');
    (shadow?.querySelector('.ccx-launcher') as HTMLElement).click();
    const file = shadow?.querySelector('.ccx-msg-file') as HTMLAnchorElement;
    expect(file).not.toBeNull();
    expect(file.textContent).toContain('invoice.pdf');
    expect(file.getAttribute('href')).toBe('/api/attachments/invoice.pdf');
  });

  it('polls agent replies on a short 2s cadence (not 8s)', async () => {
    const setIntervalSpy = vi.spyOn(window, 'setInterval');
    localStorage.setItem(`convocx-widget:${SITE_KEY}`, JSON.stringify({
      conversationId: 'c-2', visitorToken: 'tok-2', visitor: { email: 'jane@example.com' },
    }));
    init({ siteKey: SITE_KEY, apiBase: '/api' });
    await new Promise((r) => setTimeout(r, 30));
    expect(setIntervalSpy.mock.calls.some(([, ms]) => ms === 2000)).toBe(true);
    setIntervalSpy.mockRestore();
  });

  it('uses the pre-chat email for Continue by email and asks only to verify it', async () => {
    localStorage.setItem(`convocx-widget:${SITE_KEY}`, JSON.stringify({
      conversationId: 'c-email', visitorToken: 'tok-email', visitor: { email: 'jane@example.com', name: 'Jane' },
    }));
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/widget/conversation')) {
        return { ok: true, status: 200, json: async () => ({ status: 'open', options: { allowAttachments: false, allowScreenShare: false }, messages: [] }) } as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    }));
    init({ siteKey: SITE_KEY, apiBase: '/api' });
    await new Promise((r) => setTimeout(r, 50));
    const shadow = document.getElementById('convocx-widget')?.shadowRoot;
    (shadow?.querySelector('.ccx-launcher') as HTMLElement).click();
    (shadow?.querySelector('[data-act="email"]') as HTMLElement).click();
    const verify = shadow?.querySelector('[data-testid="transfer-email-verify"]');
    expect(verify?.textContent).toContain('jane@example.com');
    expect(shadow?.querySelector('#ccx-transfer-email')).toBeNull();
    expect(shadow?.querySelector('.ccx-prechat .ccx-send')?.textContent).toContain('Verify');
  });

  it('shows an in-widget CSAT textarea and moves Start new chat to the bottom when an agent resolves', async () => {
    localStorage.setItem(`convocx-widget:${SITE_KEY}`, JSON.stringify({
      conversationId: 'c-resolved', visitorToken: 'tok-resolved', visitor: { email: 'jane@example.com' },
    }));
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/widget/config')) {
        return {
          ok: true, status: 200,
          json: async () => ({
            config: {
              enabled: true, name: 'Acme', greeting: 'Hi', primaryColor: '#1db954', chatBubble: '', siteKey: SITE_KEY,
              preChat: { enabled: true, fields: [{ key: 'email', label: 'Email address', required: true }] },
            },
          }),
        } as Response;
      }
      if (url.includes('/widget/conversation')) {
        return {
          ok: true, status: 200,
          json: async () => ({
            status: 'resolved',
            options: { allowAttachments: false, allowScreenShare: false },
            csatAvailable: true,
            csatSubmitted: false,
            csatMessage: 'How did we do? Rate this conversation from 1 to 5',
            messages: [],
          }),
        } as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    }));
    init({ siteKey: SITE_KEY, apiBase: '/api' });
    await new Promise((r) => setTimeout(r, 80));
    const shadow = document.getElementById('convocx-widget')?.shadowRoot;
    const feedback = shadow?.querySelector('.ccx-csat-feedback') as HTMLTextAreaElement | null;
    expect(feedback).not.toBeNull();
    expect(feedback?.tagName).toBe('TEXTAREA');
    const ended = shadow?.querySelector('.ccx-ended');
    const children = ended ? [...ended.children] : [];
    const last = children[children.length - 1] as HTMLElement | undefined;
    expect(last?.textContent).toContain('Start a new chat');
    expect(ended?.textContent).toContain('How did we do');
  });

  it('plays the customer chime even when the widget is open and visible', async () => {
    localStorage.setItem(`convocx-widget:${SITE_KEY}`, JSON.stringify({
      conversationId: 'c-visible', visitorToken: 'tok-visible', visitor: { email: 'jane@example.com' },
    }));
    let polls = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/widget/config')) {
        return { ok: true, status: 200, json: async () => ({ config: { enabled: true, name: 'Acme', greeting: 'Hi', primaryColor: '#1db954', chatBubble: '', siteKey: SITE_KEY, preChat: { enabled: true, fields: [{ key: 'email', label: 'Email', required: true }] } } }) } as Response;
      }
      if (url.includes('/widget/conversation')) {
        polls += 1;
        return { ok: true, status: 200, json: async () => ({
          status: 'open', options: { allowAttachments: false, allowScreenShare: false },
          messages: polls > 1 ? [{ id: 'agent-visible', direction: 'in', body: 'Ping', at: new Date().toISOString() }] : [],
        }) } as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    }));
    const setIntervalSpy = vi.spyOn(window, 'setInterval');
    let audioStarts = 0;
    class FakeOsc { frequency = { value: 0 }; connect() {} start() { audioStarts += 1; } stop() {} }
    class FakeGain { gain = { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }; connect() {} }
    class FakeAudioContext {
      state = 'running'; currentTime = 0; destination = {};
      createOscillator() { return new FakeOsc(); }
      createGain() { return new FakeGain(); }
      resume() { return Promise.resolve(); }
    }
    vi.stubGlobal('AudioContext', FakeAudioContext);
    init({ siteKey: SITE_KEY, apiBase: '/api' });
    await new Promise((r) => setTimeout(r, 50));
    const shadow = document.getElementById('convocx-widget')?.shadowRoot;
    (shadow?.querySelector('.ccx-launcher') as HTMLElement).click();
    const callbacks = setIntervalSpy.mock.calls.filter(([, ms]) => ms === 2000).map(([fn]) => fn as () => void);
    // Trigger one poll tick that receives the new agent message while visible/open.
    for (const cb of callbacks) cb();
    await new Promise((r) => setTimeout(r, 60));
    expect(audioStarts).toBeGreaterThan(0);
    setIntervalSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it('shows a sound unlock prompt when autoplay is blocked, then replays the pending chime on click', async () => {
    localStorage.setItem(`convocx-widget:${SITE_KEY}`, JSON.stringify({
      conversationId: 'c-blocked', visitorToken: 'tok-blocked', visitor: { email: 'jane@example.com' },
    }));
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/widget/config')) {
        return { ok: true, status: 200, json: async () => ({ config: { enabled: true, name: 'Acme', greeting: 'Hi', primaryColor: '#1db954', chatBubble: '', siteKey: SITE_KEY, preChat: { enabled: true, fields: [{ key: 'email', label: 'Email', required: true }] } } }) } as Response;
      }
      if (url.includes('/widget/conversation')) {
        return { ok: true, status: 200, json: async () => ({
          status: 'open', options: { allowAttachments: false, allowScreenShare: false },
          messages: [{ id: 'agent-blocked', direction: 'in', body: 'Are you there?', at: new Date().toISOString() }],
        }) } as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    }));
    let gesture = false;
    let audioStarts = 0;
    class FakeOsc { frequency = { value: 0 }; connect() {} start() { audioStarts += 1; } stop() {} }
    class FakeGain { gain = { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }; connect() {} }
    class FakeBlockedAudioContext {
      state: AudioContextState = 'suspended';
      currentTime = 0;
      destination = {};
      createOscillator() { return new FakeOsc(); }
      createGain() { return new FakeGain(); }
      resume() {
        if (gesture) this.state = 'running';
        return Promise.resolve();
      }
    }
    vi.stubGlobal('AudioContext', FakeBlockedAudioContext);
    init({ siteKey: SITE_KEY, apiBase: '/api' });
    await new Promise((r) => setTimeout(r, 80));
    const shadow = document.getElementById('convocx-widget')?.shadowRoot;
    const prompt = shadow?.querySelector('.ccx-sound-prompt') as HTMLButtonElement;
    expect(prompt).not.toBeNull();
    expect(prompt.classList.contains('ccx-hidden')).toBe(false);
    expect(prompt.textContent).toContain('Enable reply sounds');
    expect(audioStarts).toBe(0);
    gesture = true;
    prompt.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(audioStarts).toBeGreaterThan(0);
    expect(prompt.classList.contains('ccx-hidden')).toBe(true);
    vi.unstubAllGlobals();
  });

  it('throws when siteKey is missing', () => {
    expect(() => init({} as never)).toThrow(/siteKey/);
  });
});