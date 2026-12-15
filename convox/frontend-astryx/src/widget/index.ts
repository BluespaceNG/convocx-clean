// ConvoCX web chat widget — embeddable entry (FR-3.2.1)
//
// Framework-free IIFE that can be dropped on any page:
//
//   <script src="/widget/widget.js" defer></script>
//   <script>
//     window.ConvoCXWidget.init({
//       siteKey: 'YOUR_SITE_KEY',
//       apiBase: 'https://app.convocx.com/api',
//       identityJwt: '...', // optional signed visitor identity
//     });
//   </script>
//
// Features: branded launcher (Chat Bubble mark, light-first theme), pre-chat
// form (name + email), message thread, offline capture with automatic retry,
// and optional JWT identity forwarding. All styles are isolated in a shadow
// root so the widget never collides with the host page.
import { WIDGET_CSS, CHAT_BUBBLE_SVG } from './styles';
import { fetchWidgetConfig, postWidgetMessage, WidgetApiError, normalizeApiBase, type WidgetInitConfig, type WidgetIngestPayload } from './api';
import { appendToQueue, flushQueue, readQueue, isOnline, type QueuedWidgetMessage } from './offlineQueue';

type MessageView = {
  id: string;
  direction: 'in' | 'out';
  body: string;
  queued: boolean;
  at: string;
};

interface WidgetElements {
  launcher: HTMLButtonElement;
  window: HTMLElement;
  title: HTMLElement;
  sub: HTMLElement;
  body: HTMLElement;
  composer: HTMLElement;
  input: HTMLTextAreaElement;
  send: HTMLButtonElement;
  close: HTMLButtonElement;
  status: HTMLElement;
}

interface RenderCtx {
  cfg: WidgetInitConfig;
  root: ShadowRoot;
  el: WidgetElements;
  messages: MessageView[];
  conversationId: string | null;
  visitor: { name?: string; email?: string; phone?: string; externalId?: string };
  preChat?: { enabled: boolean; fields: Array<{ key: 'name' | 'email' | 'phone'; label: string; required: boolean }> };
  opened: boolean;
  started: boolean;
  destroyed: boolean;
  online: boolean;
}

const SELF_ID = 'convocx-widget';

export function init(cfg: WidgetInitConfig): void {
  if (!cfg?.siteKey) throw new Error('ConvoCXWidget.init requires a siteKey');
  if (document.getElementById(SELF_ID)) return;
  // Pasted into <head> (or otherwise before <body> exists)? Wait for DOMContentLoaded
  // instead of throwing on appendChild — the button must appear regardless of placement.
  if (!document.body) {
    document.addEventListener('DOMContentLoaded', () => init(cfg), { once: true });
    return;
  }

  const host = document.createElement('div');
  host.id = SELF_ID;
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = WIDGET_CSS;
  shadow.appendChild(style);

  const container = document.createElement('div');
  container.className = 'ccx-root';
  container.innerHTML = `
    <button class="ccx-launcher" type="button" aria-label="Open chat">
      ${CHAT_BUBBLE_SVG}
    </button>
    <div class="ccx-window ccx-hidden">
      <div class="ccx-header">
        <span class="ccx-header-mark">${CHAT_BUBBLE_SVG}</span>
        <div>
          <div class="ccx-header-title">ConvoCX</div>
          <div class="ccx-header-sub">${cfg.title || 'We typically reply in minutes'}</div>
        </div>
        <button class="ccx-header-close" type="button" aria-label="Close chat">&times;</button>
      </div>
      <div class="ccx-body"></div>
      <div class="ccx-status"></div>
      <div class="ccx-composer ccx-hidden">
        <textarea placeholder="Type your message…" rows="1" aria-label="Message"></textarea>
        <button class="ccx-send" type="button">Send</button>
      </div>
    </div>
  `;
  shadow.appendChild(container);

  const ctx: RenderCtx = {
    cfg,
    root: shadow,
    el: {
      launcher: container.querySelector('.ccx-launcher') as HTMLButtonElement,
      window: container.querySelector('.ccx-window') as HTMLElement,
      title: container.querySelector('.ccx-header-title') as HTMLElement,
      sub: container.querySelector('.ccx-header-sub') as HTMLElement,
      body: container.querySelector('.ccx-body') as HTMLElement,
      composer: container.querySelector('.ccx-composer') as HTMLElement,
      input: container.querySelector('textarea') as HTMLTextAreaElement,
      send: container.querySelector('.ccx-send') as HTMLButtonElement,
      close: container.querySelector('.ccx-header-close') as HTMLButtonElement,
      status: container.querySelector('.ccx-status') as HTMLElement,
    },
    messages: [],
    conversationId: null,
    visitor: {},
    opened: false,
    started: false,
    destroyed: false,
    online: isOnline(),
  };

  document.body.appendChild(host);
  wire(ctx);
  void applyBranding(ctx);
  void flushQueued(ctx);
}

function wire(ctx: RenderCtx): void {
  ctx.el.launcher.addEventListener('click', () => toggle(ctx));
  ctx.el.close.addEventListener('click', () => close(ctx));
  ctx.el.send.addEventListener('click', () => void sendCurrent(ctx));
  ctx.el.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendCurrent(ctx);
    }
  });
  window.addEventListener('online', () => void onConnectivity(ctx));
  window.addEventListener('offline', () => {
    ctx.online = false;
    renderStatus(ctx);
  });
}

async function applyBranding(ctx: RenderCtx): Promise<void> {
  try {
    const cfg = await fetchWidgetConfig(ctx.cfg);
    if (!cfg || ctx.destroyed) return;
    if (cfg.config.primaryColor) {
      (ctx.root.host as HTMLElement).style.setProperty('--ccx-primary', cfg.config.primaryColor);
    }
    ctx.cfg.title = ctx.cfg.title || cfg.config.title || cfg.config.name;
    ctx.preChat = cfg.config.preChat;
    ctx.el.title.textContent = cfg.config.title || cfg.config.name || 'ConvoCX';
    ctx.el.sub.textContent = ctx.cfg.title || cfg.config.greeting || 'We typically reply in minutes';
  } catch {
    // Branding is best-effort; the default theme still renders.
  }
}

function toggle(ctx: RenderCtx): void {
  if (ctx.opened) close(ctx);
  else open(ctx);
}

function open(ctx: RenderCtx): void {
  ctx.opened = true;
  ctx.el.window.classList.remove('ccx-hidden');
  ctx.el.launcher.classList.add('ccx-open');
  ctx.el.launcher.setAttribute('aria-label', 'Close chat');
  render(ctx);
  ctx.el.input.focus();
}

function close(ctx: RenderCtx): void {
  ctx.opened = false;
  ctx.el.window.classList.add('ccx-hidden');
  ctx.el.launcher.classList.remove('ccx-open');
  ctx.el.launcher.setAttribute('aria-label', 'Open chat');
}

function render(ctx: RenderCtx): void {
  if (!ctx.started) {
    renderPreChat(ctx);
    return;
  }
  renderThread(ctx);
  ctx.el.composer.classList.remove('ccx-hidden');
}

function renderPreChat(ctx: RenderCtx): void {
  const preChat = ctx.preChat;
  if (preChat && preChat.enabled === false) {
    ctx.started = true;
    renderThread(ctx);
    ctx.el.composer.classList.remove('ccx-hidden');
    return;
  }
  const fields = preChat?.fields?.length
    ? preChat.fields
    : [
        { key: 'name' as const, label: 'Your name', required: false },
        { key: 'email' as const, label: 'Email address', required: true },
      ];
  const inputFor = (key: 'name' | 'email' | 'phone') =>
    key === 'email'
      ? `<input class="ccx-input" id="ccx-email" type="email" autocomplete="email" placeholder="jane@example.com" />`
      : key === 'phone'
        ? `<input class="ccx-input" id="ccx-phone" type="tel" autocomplete="tel" placeholder="+234 ..." />`
        : `<input class="ccx-input" id="ccx-name" type="text" autocomplete="name" placeholder="Jane Doe" />`;
  ctx.el.body.innerHTML = `
    <div class="ccx-form-title">Start a conversation</div>
    <div class="ccx-form-sub">Leave your details and we'll get back to you shortly.</div>
    <form class="ccx-prechat">
      ${fields.map((f) => `
      <div class="ccx-field">
        <label for="ccx-${f.key}">${f.label}${f.required ? ' *' : ''}</label>
        ${inputFor(f.key)}
      </div>`).join('')}
      <button class="ccx-send" type="submit" style="width:100%">Start chat</button>
    </form>
  `;

  const form = ctx.el.body.querySelector('.ccx-prechat') as HTMLFormElement;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = (key: string) => (form.querySelector(`#ccx-${key}`) as HTMLInputElement | null)?.value.trim() ?? '';
    for (const f of fields) {
      if (f.required && !val(f.key)) {
        renderFormError(ctx, `Please enter your ${f.label.toLowerCase()} so we can reply to you.`);
        return;
      }
    }
    ctx.visitor = {
      name: val('name') || undefined,
      email: val('email') || undefined,
      phone: val('phone') || undefined,
    };
    ctx.started = true;
    renderThread(ctx);
    ctx.el.composer.classList.remove('ccx-hidden');
    ctx.el.input.focus();
  });
}

function renderFormError(ctx: RenderCtx, message: string): void {
  const existing = ctx.el.body.querySelector('.ccx-error');
  if (existing) existing.remove();
  const err = document.createElement('div');
  err.className = 'ccx-error';
  err.textContent = message;
  ctx.el.body.appendChild(err);
}

function renderThread(ctx: RenderCtx): void {
  const list = document.createElement('div');
  list.className = 'ccx-messages';
  for (const m of ctx.messages) {
    const node = document.createElement('div');
    node.className = `ccx-msg ${m.direction}${m.queued ? ' ccx-queued' : ''}`;
    node.textContent = m.body;
    const meta = document.createElement('div');
    meta.className = 'ccx-msg-meta';
    meta.textContent = `${m.queued ? 'Queued · ' : ''}${formatTime(m.at)}`;
    node.appendChild(meta);
    list.appendChild(node);
  }
  ctx.el.body.replaceChildren(list);
  ctx.el.body.scrollTop = ctx.el.body.scrollHeight;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function renderStatus(ctx: RenderCtx): void {
  const pending = readQueue(ctx.cfg.siteKey).length;
  const parts: string[] = [];
  if (!ctx.online) parts.push('You are offline — messages are queued');
  else if (pending > 0) parts.push(`${pending} message${pending === 1 ? '' : 's'} waiting to send`);
  else parts.push('All caught up');
  ctx.el.status.textContent = parts.join(' · ');
  ctx.el.status.classList.toggle('ccx-offline', !ctx.online);
}

async function sendCurrent(ctx: RenderCtx): Promise<void> {
  const body = ctx.el.input.value.trim();
  if (!body) return;
  ctx.el.input.value = '';
  ctx.el.send.disabled = true;

  const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const view: MessageView = { id, direction: 'out', body, queued: false, at: new Date().toISOString() };
  ctx.messages.push(view);
  renderThread(ctx);
  renderStatus(ctx);

  try {
    if (isOnline()) {
      const res = await postWidgetMessage(ctx.cfg, {
        siteKey: ctx.cfg.siteKey,
        visitor: ctx.visitor,
        body,
      });
      ctx.conversationId = res.conversation_id;
    } else {
      throw new WidgetApiError('offline', 0);
    }
  } catch {
    view.queued = true;
    ctx.online = false;
    appendToQueue({
      id,
      siteKey: ctx.cfg.siteKey,
      visitor: ctx.visitor,
      body,
      queuedAt: new Date().toISOString(),
    });
    renderThread(ctx);
    renderStatus(ctx);
  } finally {
    ctx.el.send.disabled = false;
    ctx.el.input.focus();
  }
}

async function flushQueued(ctx: RenderCtx): Promise<void> {
  await flushQueue(ctx.cfg.siteKey, async (msg: QueuedWidgetMessage) => {
    const res = await postWidgetMessage(ctx.cfg, {
      siteKey: msg.siteKey,
      visitor: msg.visitor,
      body: msg.body,
    });
    ctx.conversationId = res.conversation_id;
    // Reflect the delivered message in the open thread.
    const view: MessageView = {
      id: msg.id,
      direction: 'out',
      body: msg.body,
      queued: false,
      at: msg.queuedAt,
    };
    ctx.messages.push(view);
    if (ctx.started) renderThread(ctx);
  });
  renderStatus(ctx);
}

async function onConnectivity(ctx: RenderCtx): Promise<void> {
  ctx.online = isOnline();
  renderStatus(ctx);
  if (ctx.online) await flushQueued(ctx);
}

// Global registration: window.ConvoCXWidget
const globalScope = (typeof window !== 'undefined' ? window : globalThis) as unknown as {
  ConvoCXWidget?: { init: typeof init };
};

if (globalScope && typeof document !== 'undefined') {
  globalScope.ConvoCXWidget = { init };
}

export { normalizeApiBase, postWidgetMessage, fetchWidgetConfig, WidgetApiError };
export type { WidgetInitConfig, WidgetIngestPayload };