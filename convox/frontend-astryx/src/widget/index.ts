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
import { WIDGET_CSS, CHAT_BUBBLE_SVG, CHAT_BUBBLE_SVG_INVERTED } from './styles';
import { ALLPOST_LOGO_DATA_URI } from './brandAssets';

import {
  fetchWidgetConfig,
  postWidgetMessage,
  fetchConversationState,
  fetchWidgetArticles,
  endWidgetChat,
  transferWidgetEmail,
  joinWidgetVideoCall,
  requestWidgetCall,
  rateWidgetChat,
  WidgetApiError,
  normalizeApiBase,
  type WidgetInitConfig,
  type WidgetIngestPayload,
  type WidgetArticle,
} from './api';
import { appendToQueue, flushQueue, readQueue, isOnline, type QueuedWidgetMessage } from './offlineQueue';
import { inferContentType } from '../inbox/fileTypes';
import { isAllPostBundleHost } from '../brand/hostMode';

/** Footer co-brand only when the widget is served by the AllPost bundle host;
 *  standalone ConvoCX shows the ConvoCX mark/name (same Chat Bubble logo). */
function widgetBundleFooter(cfg: WidgetInitConfig): boolean {
  try {
    if (cfg.apiBase) {
      const base = typeof window !== 'undefined' ? window.location.href : 'https://app.convocx.com/';
      return isAllPostBundleHost(new URL(cfg.apiBase, base).hostname);
    }
  } catch {
    // malformed apiBase — fall through to host detection
  }
  return typeof window !== 'undefined' && isAllPostBundleHost(window.location.hostname);
}

type WidgetAttachment = {
  name?: string;
  fileType?: 'image' | 'audio' | 'video' | 'file' | string;
  dataUrl?: string;
};

type MessageView = {
  id: string;
  direction: 'in' | 'out';
  body: string;
  queued: boolean;
  at: string;
  attachments?: WidgetAttachment[];
};

interface WidgetElements {
  launcher: HTMLButtonElement;
  badge: HTMLElement;
  window: HTMLElement;
  title: HTMLElement;
  sub: HTMLElement;
  body: HTMLElement;
  composer: HTMLElement;
  input: HTMLTextAreaElement;
  send: HTMLButtonElement;
  close: HTMLButtonElement;
  status: HTMLElement;
  actions: HTMLElement;
  articlesBtn: HTMLButtonElement;
  emailBtn: HTMLButtonElement;
  endBtn: HTMLButtonElement;
  videoBtn: HTMLButtonElement;
  callBtn: HTMLButtonElement;
  logoSpan: HTMLElement;
  headerMark: HTMLElement;
  attachLabel: HTMLElement;
  attachInput: HTMLInputElement;
  attachChips: HTMLElement;
  soundPrompt: HTMLButtonElement;
}

interface RenderCtx {
  cfg: WidgetInitConfig;
  root: ShadowRoot;
  el: WidgetElements;
  messages: MessageView[];
  conversationId: string | null;
  visitor: Record<string, string>;
  preChat?: {
    enabled: boolean;
    fields: Array<{ key: string; label: string; required: boolean; type?: 'text' | 'email' | 'phone' | 'number' }>;
  };
  opened: boolean;
  started: boolean;
  destroyed: boolean;
  online: boolean;
  visitorToken: string | null;
  seenIds: Set<string>;
  unread: number;
  ended: boolean;
  options: { allowAttachments: boolean; allowScreenShare: boolean };
  greeting: string;
  position: 'left' | 'right';
  logoVariant: 'default' | 'inverted';
  csatAvailable: boolean;
  csatMessage?: string;
  pendingFiles: File[];
  articles: WidgetArticle[] | null;
  view: 'main' | 'articles' | 'article' | 'email' | 'ended';
  audio: AudioContext | null;
  audioUnlocked: boolean;
  pendingTone: 'message' | 'reminder' | null;
  reminderAt: number;
  pollTimer: number | null;
}

const SELF_ID = 'convocx-widget';

function makeEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function appendTrustedSvg(parent: HTMLElement, markup: string): void {
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const root = doc.documentElement;
  if (root && root.nodeName.toLowerCase() === 'svg') {
    parent.replaceChildren(document.importNode(root, true));
  } else {
    parent.replaceChildren();
  }
}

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
  const showBundleFooter = widgetBundleFooter(cfg);

  const soundPrompt = makeEl('button', 'ccx-sound-prompt ccx-hidden');
  soundPrompt.type = 'button';
  soundPrompt.setAttribute('aria-label', 'Enable reply sounds');
  soundPrompt.dataset.testid = 'widget-sound-unlock';
  const bell = makeEl('span', undefined, '🔔');
  bell.setAttribute('aria-hidden', 'true');
  soundPrompt.append(bell, makeEl('span', undefined, 'Enable reply sounds'));

  const launcher = makeEl('button', 'ccx-launcher');
  launcher.type = 'button';
  launcher.setAttribute('aria-label', 'Open chat');
  const logoSpan = makeEl('span', 'ccx-logo');
  const badge = makeEl('span', 'ccx-badge ccx-hidden', '0');
  launcher.append(logoSpan, badge);

  const win = makeEl('div', 'ccx-window ccx-hidden');
  const header = makeEl('div', 'ccx-header');
  const headerMark = makeEl('span', 'ccx-header-mark');
  const headerText = makeEl('div');
  const title = makeEl('div', 'ccx-header-title', 'ConvoCX');
  const sub = makeEl('div', 'ccx-header-sub', cfg.greeting || 'We typically reply in minutes');
  headerText.append(title, sub);
  const close = makeEl('button', 'ccx-header-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close chat');
  header.append(headerMark, headerText, close);

  const body = makeEl('div', 'ccx-body');
  const status = makeEl('div', 'ccx-status');

  const actions = makeEl('div', 'ccx-actions ccx-hidden');
  const addAction = (act: string, label: string, extra = ''): HTMLButtonElement => {
    const btn = makeEl('button', `ccx-action-btn${extra ? ` ${extra}` : ''}`, label);
    btn.type = 'button';
    btn.dataset.act = act;
    return btn;
  };
  const callBtn = addAction('call', '📞 Request a call');
  const videoBtn = addAction('video', '🎥 Join video call', 'ccx-hidden');
  const articlesBtn = addAction('articles', 'Help articles');
  const emailBtn = addAction('email', 'Continue by email');
  const endBtn = addAction('end', 'End chat', 'ccx-action-btn--danger');
  actions.append(callBtn, videoBtn, articlesBtn, emailBtn, endBtn);

  const composer = makeEl('div', 'ccx-composer ccx-hidden');
  const attachLabel = makeEl('label', 'ccx-attach ccx-hidden');
  attachLabel.setAttribute('aria-label', 'Attach a file');
  attachLabel.append('📎');
  const attachInput = makeEl('input');
  attachInput.type = 'file';
  attachInput.multiple = true;
  attachInput.hidden = true;
  attachLabel.append(attachInput);
  const input = makeEl('textarea');
  input.placeholder = 'Type your message…';
  input.rows = 2;
  input.setAttribute('aria-label', 'Message');
  const send = makeEl('button', 'ccx-send', 'Send');
  send.type = 'button';
  composer.append(attachLabel, input, send);

  const attachChips = makeEl('div', 'ccx-attach-chips ccx-hidden');

  const powered = makeEl('div', 'ccx-powered');
  powered.append(makeEl('span', 'ccx-powered__label', 'Powered by'));
  const brandLink = (label: string): HTMLAnchorElement => {
    const a = document.createElement('a');
    a.className = 'ccx-powered__brand';
    a.href = 'https://allpost.co';
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    const mark = makeEl('span', 'ccx-powered__logo ccx-powered__logo--mark');
    appendTrustedSvg(mark, CHAT_BUBBLE_SVG);
    a.append(mark, makeEl('span', undefined, label));
    return a;
  };
  if (showBundleFooter) {
    const allpost = document.createElement('a');
    allpost.className = 'ccx-powered__brand';
    allpost.href = 'https://allpost.co';
    allpost.target = '_blank';
    allpost.rel = 'noopener noreferrer';
    const img = makeEl('img', 'ccx-powered__logo ccx-powered__logo--img');
    img.src = ALLPOST_LOGO_DATA_URI;
    img.alt = '';
    img.width = 14;
    img.height = 14;
    img.setAttribute('aria-hidden', 'true');
    allpost.append(img, makeEl('span', undefined, 'AllPost'));
    const sep = makeEl('span', 'ccx-powered__sep', '×');
    sep.setAttribute('aria-hidden', 'true');
    powered.append(allpost, sep, brandLink('ConvoCX'));
  } else {
    powered.append(brandLink('ConvoCX'));
  }

  win.append(header, body, status, actions, composer, attachChips, powered);
  container.append(soundPrompt, launcher, win);
  shadow.appendChild(container);

  const ctx: RenderCtx = {
    cfg,
    root: shadow,
    el: {
      launcher,
      window: win,
      title,
      sub,
      body,
      composer,
      input,
      send,
      close,
      status,
      badge,
      actions,
      articlesBtn,
      emailBtn,
      endBtn,
      videoBtn,
      callBtn,
      logoSpan,
      headerMark,
      attachLabel,
      attachInput,
      attachChips,
      soundPrompt,
    },
    messages: [],
    conversationId: null,
    visitor: {},
    opened: false,
    started: false,
    destroyed: false,
    online: isOnline(),
    visitorToken: null,
    seenIds: new Set(),
    unread: 0,
    ended: false,
    options: { allowAttachments: false, allowScreenShare: false },
    greeting: cfg.greeting || 'Hi there! How can we help?',
    position: cfg.position === 'left' ? 'left' : 'right',
    logoVariant: cfg.logoVariant === 'inverted' ? 'inverted' : 'default',
    preChat: cfg.preChat,
    csatAvailable: false,
    pendingFiles: [],
    articles: null,
    view: 'main',
    audio: null,
    audioUnlocked: false,
    pendingTone: null,
    reminderAt: 0,
    pollTimer: null,
  };

  // Restore a previous conversation on this device (replies keep flowing).
  restoreSession(ctx);
  if (ctx.cfg.primaryColor) {
    host.style.setProperty('--ccx-primary', ctx.cfg.primaryColor);
  }
  if (ctx.cfg.title) {
    ctx.el.title.textContent = ctx.cfg.title;
  }
  applyPosition(ctx);
  applyLauncherIcon(ctx);

  document.body.appendChild(host);
  wire(ctx);
  void applyBranding(ctx);
  void flushQueued(ctx);
  if (ctx.visitorToken) startPolling(ctx);
}

function storageKey(cfg: WidgetInitConfig): string {
  return `convocx-widget:${cfg.siteKey}`;
}

function restoreSession(ctx: RenderCtx): void {
  try {
    const raw = localStorage.getItem(storageKey(ctx.cfg)) ?? sessionStorage.getItem(storageKey(ctx.cfg));
    if (!raw) return;
    const saved = JSON.parse(raw) as { conversationId?: string; visitorToken?: string; visitor?: Record<string, string> };
    if (saved.conversationId) ctx.conversationId = saved.conversationId;
    if (saved.visitorToken) ctx.visitorToken = saved.visitorToken;
    if (saved.visitor) ctx.visitor = saved.visitor;
    // Start in the thread only when the restored session still carries the
    // visitor identity; otherwise the pre-chat form gates the composer.
    ctx.started = Boolean(saved.visitorToken && saved.visitor && Object.keys(saved.visitor).length > 0);
  } catch {
    /* storage unavailable — fresh session */
  }
}

const DEFAULT_PRE_CHAT_FIELDS = [
  { key: 'name', label: 'Your name', required: false, type: 'text' as const },
  { key: 'email', label: 'Email address', required: true, type: 'email' as const },
];

function preChatFields(ctx: RenderCtx) {
  return (ctx.preChat?.fields?.length ? ctx.preChat.fields : DEFAULT_PRE_CHAT_FIELDS)
    .map((f) => ({ ...f, key: String(f.key).replace(/[^a-zA-Z0-9_]/g, '_') || 'field' }));
}

/** True when the widget may show the chat composer: either pre-chat is off,
 *  or every required pre-chat field has a valid value in the session. */
function hasCompletedPreChat(ctx: RenderCtx): boolean {
  if (ctx.preChat && ctx.preChat.enabled === false) return true;
  return preChatFields(ctx).every((f) => {
    if (!f.required) return true;
    const v = String(ctx.visitor[f.key] ?? '').trim();
    if (!v) return false;
    if (f.key === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return false;
    return true;
  });
}

function resetToPreChat(ctx: RenderCtx): void {
  clearSession(ctx);
  ctx.visitorToken = null;
  ctx.conversationId = null;
  ctx.started = false;
  ctx.messages = [];
  ctx.seenIds.clear();
  ctx.ended = false;
  ctx.pendingFiles = [];
  ctx.el.composer.classList.add('ccx-hidden');
  ctx.el.actions.classList.add('ccx-hidden');
}

function persistSession(ctx: RenderCtx): void {
  const payload = JSON.stringify({
    conversationId: ctx.conversationId,
    visitorToken: ctx.visitorToken,
    visitor: ctx.visitor,
  });
  try { localStorage.setItem(storageKey(ctx.cfg), payload); } catch { /* private mode */ }
  try { sessionStorage.setItem(storageKey(ctx.cfg), payload); } catch { /* private mode */ }
}

function clearSession(ctx: RenderCtx): void {
  try { localStorage.removeItem(storageKey(ctx.cfg)); } catch { /* ignore */ }
  try { sessionStorage.removeItem(storageKey(ctx.cfg)); } catch { /* ignore */ }
}

function applyLauncherIcon(ctx: RenderCtx): void {
  // The launcher always uses the approved ConvoCX Chat Bubble mark; only the
  // colour style (default / inverted) is configurable.
  const svg = ctx.logoVariant === 'inverted' ? CHAT_BUBBLE_SVG_INVERTED : CHAT_BUBBLE_SVG;
  appendTrustedSvg(ctx.el.logoSpan, svg);
  appendTrustedSvg(ctx.el.headerMark, svg);
}

function applyPosition(ctx: RenderCtx): void {
  ctx.root.querySelector('.ccx-root')?.classList.toggle('ccx-left', ctx.position === 'left');
}

function wire(ctx: RenderCtx): void {
  ctx.el.articlesBtn.addEventListener('click', () => void openArticles(ctx));
  ctx.el.emailBtn.addEventListener('click', () => { ctx.view = 'email'; renderEmailView(ctx); });
  ctx.el.endBtn.addEventListener('click', () => void endChat(ctx));
  ctx.el.videoBtn.addEventListener('click', () => void joinVideoFromWidget(ctx));
  ctx.el.callBtn.addEventListener('click', () => void requestCallFromWidget(ctx));
  ctx.el.attachInput.addEventListener('change', () => {
    const files = [...(ctx.el.attachInput.files ?? [])];
    ctx.el.attachInput.value = '';
    for (const f of files) {
      if (ctx.pendingFiles.length >= 5) break;
      if (f.size > 10 * 1024 * 1024) {
        ctx.el.status.textContent = `"${f.name}" is larger than 10 MB`;
        continue;
      }
      ctx.pendingFiles.push(f);
    }
    renderAttachChips(ctx);
  });
  ctx.el.launcher.addEventListener('click', () => toggle(ctx));
  ctx.el.soundPrompt.addEventListener('click', () => {
    // Explicit user gesture: browsers allow AudioContext.resume() here.
    ctx.pendingTone = ctx.pendingTone ?? 'message';
    primeAudio(ctx);
    if (ctx.audio?.state === 'running') unlockWidgetAudio(ctx);
  });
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
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') primeAudio(ctx);
    if (isActivelyViewing(ctx)) markWidgetSeen(ctx);
  });
  // Prime/resume the audio context on the first user interaction anywhere on
  // the page so an agent reply can chime even if the widget was restored.
  const primeOnGesture = () => primeAudio(ctx);
  document.addEventListener('pointerdown', primeOnGesture, { capture: true, passive: true });
  document.addEventListener('keydown', primeOnGesture, { capture: true });
}

async function applyBranding(ctx: RenderCtx): Promise<void> {
  try {
    const cfg = await fetchWidgetConfig(ctx.cfg);
    if (ctx.destroyed) return;
    if (cfg) {
      if (cfg.config.primaryColor) {
        (ctx.root.host as HTMLElement).style.setProperty('--ccx-primary', cfg.config.primaryColor);
      }
      ctx.cfg.title = ctx.cfg.title || cfg.config.title || cfg.config.name;
      if (cfg.config.preChat) ctx.preChat = cfg.config.preChat;
      if (cfg.config.position) {
        ctx.position = cfg.config.position;
        applyPosition(ctx);
      }
      if (cfg.config.greeting) ctx.greeting = cfg.config.greeting;
      if (cfg.config.logoVariant) {
        ctx.logoVariant = cfg.config.logoVariant;
      }
      applyLauncherIcon(ctx);
      ctx.el.title.textContent = cfg.config.title || cfg.config.name || 'ConvoCX';
      ctx.el.sub.textContent = ctx.greeting || 'We typically reply in minutes';
    }
  } catch {
    // Branding is best-effort; the default theme still renders.
  }
  // A pre-chat form is required before the composer: never leave an old or
  // partial session in the thread without the required visitor fields.
  if (!hasCompletedPreChat(ctx) && (ctx.started || ctx.visitorToken)) {
    resetToPreChat(ctx);
  }
  if (ctx.opened && ctx.view === 'main') {
    render(ctx);
    if (!ctx.started) (ctx.el.body.querySelector('.ccx-input') as HTMLInputElement | null)?.focus();
  }
}

function toggle(ctx: RenderCtx): void {
  if (ctx.opened) close(ctx);
  else open(ctx);
}

function open(ctx: RenderCtx): void {
  primeAudio(ctx);
  ctx.opened = true;
  markWidgetSeen(ctx);
  ctx.el.window.classList.remove('ccx-hidden');
  ctx.el.launcher.classList.add('ccx-open');
  ctx.el.launcher.setAttribute('aria-label', 'Close chat');
  render(ctx);
  if (ctx.started) ctx.el.input.focus();
  else (ctx.el.body.querySelector('.ccx-input') as HTMLInputElement | null)?.focus();
}

function close(ctx: RenderCtx): void {
  ctx.opened = false;
  ctx.el.window.classList.add('ccx-hidden');
  ctx.el.launcher.classList.remove('ccx-open');
  ctx.el.launcher.setAttribute('aria-label', 'Open chat');
}

function render(ctx: RenderCtx): void {
  if (ctx.view !== 'main') return;
  if (!ctx.started) {
    ctx.el.composer.classList.add('ccx-hidden');
    ctx.el.actions.classList.add('ccx-hidden');
    renderPreChat(ctx);
    return;
  }
  renderThread(ctx);
  ctx.el.composer.classList.remove('ccx-hidden');
  ctx.el.actions.classList.remove('ccx-hidden');
  updateAttachVisibility(ctx);
}

function updateAttachVisibility(ctx: RenderCtx): void {
  const show = !ctx.ended && (ctx.options.allowAttachments || !ctx.conversationId);
  ctx.el.attachLabel.classList.toggle('ccx-hidden', !show);
}

function renderPreChat(ctx: RenderCtx): void {
  // Composer stays hidden until the pre-chat form is completed (when enabled).
  ctx.el.composer.classList.add('ccx-hidden');
  const preChat = ctx.preChat;
  if (preChat && preChat.enabled === false) {
    ctx.started = true;
    renderThread(ctx);
    ctx.el.composer.classList.remove('ccx-hidden');
    ctx.el.actions.classList.remove('ccx-hidden');
    updateAttachVisibility(ctx);
    return;
  }
  const fields = preChatFields(ctx);
  const inputType = (tp?: string): string => (tp === 'email' ? 'email' : tp === 'phone' ? 'tel' : tp === 'number' ? 'number' : 'text');
  const frag = document.createDocumentFragment();
  frag.append(
    makeEl('div', 'ccx-form-title', 'Start a conversation'),
    makeEl('div', 'ccx-form-sub', "Leave your details and we'll get back to you shortly."),
  );
  const form = document.createElement('form');
  form.className = 'ccx-prechat';
  for (const f of fields) {
    const field = makeEl('div', 'ccx-field');
    const label = makeEl('label');
    label.htmlFor = `ccx-${f.key}`;
    label.textContent = `${f.label}${f.required ? ' *' : ''}`;
    const fieldInput = makeEl('input', 'ccx-input');
    fieldInput.id = `ccx-${f.key}`;
    fieldInput.type = inputType(f.type);
    fieldInput.autocomplete = 'off';
    fieldInput.placeholder = f.key === 'email' ? 'jane@example.com' : f.key === 'phone' ? '+234 ...' : '';
    fieldInput.value = ctx.visitor[f.key] ?? '';
    field.append(label, fieldInput);
    form.append(field);
  }
  const submitBtn = makeEl('button', 'ccx-send', 'Start chat');
  submitBtn.type = 'submit';
  submitBtn.style.width = '100%';
  form.append(submitBtn);
  frag.append(form);
  const helpLink = makeEl('button', 'ccx-help-link', 'Browse help articles first');
  helpLink.type = 'button';
  helpLink.dataset.act = 'prechat-articles';
  frag.append(helpLink);
  ctx.el.body.replaceChildren(frag);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = (key: string) => (form.querySelector(`#ccx-${key}`) as HTMLInputElement | null)?.value.trim() ?? '';
    for (const f of fields) {
      const v = val(f.key);
      if (f.required && !v) {
        renderFormError(ctx, `Please enter your ${f.label.toLowerCase()} so we can reply to you.`);
        return;
      }
      if ((f.key === 'email' || f.type === 'email') && v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) {
        renderFormError(ctx, 'Please enter a valid email address.');
        return;
      }
    }
    ctx.visitor = {};
    for (const f of fields) {
      const v = val(f.key);
      if (v) ctx.visitor[f.key] = v;
    }
    primeAudio(ctx);
    persistSession(ctx);
    ctx.started = true;
    renderThread(ctx);
    ctx.el.composer.classList.remove('ccx-hidden');
    ctx.el.actions.classList.remove('ccx-hidden');
    updateAttachVisibility(ctx);
    ctx.el.input.focus();
  });
  ctx.el.body.querySelector('[data-act="prechat-articles"]')?.addEventListener('click', () => void openArticles(ctx));
}

function renderFormError(ctx: RenderCtx, message: string): void {
  const existing = ctx.el.body.querySelector('.ccx-error');
  if (existing) existing.remove();
  const err = document.createElement('div');
  err.className = 'ccx-error';
  err.textContent = message;
  ctx.el.body.appendChild(err);
}

function appendBodyWithLinks(node: HTMLElement, body: string): void {
  const parts = body.split(/(https?:\/\/[^\s<]+)/g);
  for (const part of parts) {
    if (/^https?:\/\//.test(part)) {
      const a = document.createElement('a');
      a.href = part;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = part;
      node.appendChild(a);
    } else if (part) {
      node.appendChild(document.createTextNode(part));
    }
  }
}

function resolveWidgetAssetUrl(ctx: RenderCtx, raw?: string): string {
  const url = (raw ?? '').trim();
  if (!url) return '';
  if (/^(https?:|data:|blob:)/i.test(url)) return url;
  try {
    const base = normalizeApiBase(ctx.cfg.apiBase);
    if (/^https?:\/\//i.test(base)) return new URL(url, base).toString();
  } catch { /* keep relative URL */ }
  return url;
}

function renderThread(ctx: RenderCtx): void {
  const list = document.createElement('div');
  list.className = 'ccx-messages';
  if (ctx.messages.length === 0 && ctx.greeting) {
    const g = document.createElement('div');
    g.className = 'ccx-msg in';
    g.textContent = ctx.greeting;
    list.appendChild(g);
  }
  for (const m of ctx.messages) {
    const node = document.createElement('div');
    node.className = `ccx-msg ${m.direction}${m.queued ? ' ccx-queued' : ''}`;
    if (m.body) appendBodyWithLinks(node, m.body);
    if (Array.isArray(m.attachments) && m.attachments.length > 0) {
      const wrap = document.createElement('div');
      wrap.className = 'ccx-msg-attachments';
      for (const att of m.attachments) {
        const url = resolveWidgetAssetUrl(ctx, att.dataUrl);
        if (!url) continue;
        if (att.fileType === 'image') {
          const img = document.createElement('img');
          img.className = 'ccx-msg-image';
          img.src = url;
          img.alt = att.name ?? 'Attachment';
          img.loading = 'lazy';
          wrap.appendChild(img);
        } else if (att.fileType === 'audio') {
          const audio = document.createElement('audio');
          audio.className = 'ccx-msg-audio';
          audio.controls = true;
          audio.src = url;
          wrap.appendChild(audio);
        } else {
          const a = document.createElement('a');
          a.className = 'ccx-msg-file';
          a.href = url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.textContent = `📎 ${att.name ?? 'Attachment'}`;
          wrap.appendChild(a);
        }
      }
      if (wrap.childElementCount > 0) node.appendChild(wrap);
    }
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

async function fileToPayload(file: File): Promise<{ filename: string; contentType: string; dataBase64: string }> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < buf.length; i += CHUNK) {
    binary += String.fromCharCode(...buf.subarray(i, i + CHUNK));
  }
  return { filename: file.name, contentType: inferContentType(file.name, file.type), dataBase64: btoa(binary) };
}

function renderAttachChips(ctx: RenderCtx): void {
  ctx.el.attachChips.replaceChildren();
  ctx.el.attachChips.classList.toggle('ccx-hidden', ctx.pendingFiles.length === 0);
  ctx.pendingFiles.forEach((f, idx) => {
    const chip = document.createElement('span');
    chip.className = 'ccx-chip';
    chip.textContent = `${f.name} `;
    const x = document.createElement('button');
    x.type = 'button';
    x.textContent = '×';
    x.setAttribute('aria-label', `Remove ${f.name}`);
    x.addEventListener('click', () => {
      ctx.pendingFiles.splice(idx, 1);
      renderAttachChips(ctx);
    });
    chip.appendChild(x);
    ctx.el.attachChips.appendChild(chip);
  });
}

async function sendCurrent(ctx: RenderCtx): Promise<void> {
  const body = ctx.el.input.value.trim();
  if (!body && ctx.pendingFiles.length === 0) return;
  if (ctx.ended && ctx.view === 'ended') return;
  primeAudio(ctx);
  // Pre-chat gate: a new visitor without the required pre-chat details must
  // never be able to type a chat message — return to the form instead.
  if (!ctx.visitorToken && !hasCompletedPreChat(ctx)) {
    ctx.started = false;
    ctx.el.composer.classList.add('ccx-hidden');
    if (ctx.opened) render(ctx);
    return;
  }
  ctx.el.input.value = '';
  ctx.el.send.disabled = true;

  const displayBody = body || ctx.pendingFiles.map((f) => `📎 ${f.name}`).join('\n');
  const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const view: MessageView = { id, direction: 'out', body: displayBody, queued: false, at: new Date().toISOString() };
  ctx.messages.push(view);
  renderThread(ctx);
  renderStatus(ctx);

  const files = [...ctx.pendingFiles];
  try {
    if (isOnline()) {
      const attachments = files.length ? await Promise.all(files.map(fileToPayload)) : undefined;
      const res = await postWidgetMessage(ctx.cfg, {
        siteKey: ctx.cfg.siteKey,
        visitor: ctx.visitor,
        body,
        ...(attachments ? { attachments } : {}),
      }, undefined, { visitorToken: ctx.visitorToken });
      ctx.conversationId = res.conversation_id;
      if (res.visitorToken) ctx.visitorToken = res.visitorToken;
      ctx.seenIds.add(res.message_id);
      view.id = res.message_id;
      ctx.pendingFiles = [];
      renderAttachChips(ctx);
      persistSession(ctx);
      startPolling(ctx);
      updateAttachVisibility(ctx);
    } else {
      throw new WidgetApiError('offline', 0);
    }
  } catch (err) {
    if (err instanceof WidgetApiError && err.code === 'PRECHAT_REQUIRED') {
      // The server still needs pre-chat details (e.g. an old session): drop the
      // optimistic bubble and show the pre-chat form instead of an error.
      const idx = ctx.messages.indexOf(view);
      if (idx >= 0) ctx.messages.splice(idx, 1);
      resetToPreChat(ctx);
      if (ctx.opened) render(ctx);
      else renderPreChat(ctx);
    } else if (err instanceof WidgetApiError && (err.status === 403 || err.status === 422)) {
      ctx.el.status.textContent = err.message;
      renderThread(ctx);
    } else {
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
    }
  } finally {
    ctx.el.send.disabled = false;
    ctx.el.input.focus();
  }
}

// ── Customer-side sounds + unread reminders ─────────────────────────────
// The visitor gets the same friendly chime when an agent replies while the
// widget is closed or the browser tab is in the background, plus a quiet
// reminder every 3 minutes until those unread replies are actually seen.

const WIDGET_REMINDER_MS = 3 * 60 * 1000;

function showSoundPrompt(ctx: RenderCtx): void {
  // Autoplay policy blocked the chime because this page has not received a
  // user gesture yet (restored session / unfocused visitor): show a small
  // visible unlock affordance next to the launcher. A single click/gesture
  // anywhere on the page or on this pill unlocks audio and replays the chime.
  try { ctx.el.soundPrompt.classList.remove('ccx-hidden'); } catch { /* element unavailable */ }
}

function hideSoundPrompt(ctx: RenderCtx): void {
  try { ctx.el.soundPrompt.classList.add('ccx-hidden'); } catch { /* element unavailable */ }
}

function unlockWidgetAudio(ctx: RenderCtx): void {
  ctx.audioUnlocked = true;
  hideSoundPrompt(ctx);
  const pending = ctx.pendingTone;
  ctx.pendingTone = null;
  if (pending) scheduleWidgetTone(ctx.audio, pending);
}

function primeAudio(ctx: RenderCtx): void {
  try {
    if (!ctx.audio) {
      const AudioCtor = window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      ctx.audio = new AudioCtor();
    }
    const ac = ctx.audio;
    if (ac.state === 'suspended') {
      void Promise.resolve(ac.resume())
        .then(() => {
          if (ctx.audio?.state === 'running') unlockWidgetAudio(ctx);
        })
        .catch(() => undefined);
    } else if (ac.state === 'running') {
      unlockWidgetAudio(ctx);
    }
  } catch { /* audio unavailable */ }
}

function isActivelyViewing(ctx: RenderCtx): boolean {
  if (!ctx.opened || ctx.view !== 'main') return false;
  return typeof document === 'undefined' || document.visibilityState === 'visible';
}

function markWidgetSeen(ctx: RenderCtx): void {
  ctx.unread = 0;
  ctx.reminderAt = 0;
  ctx.el.badge.classList.add('ccx-hidden');
  ctx.el.badge.textContent = '0';
}

function scheduleWidgetTone(ac: AudioContext | null, kind: 'message' | 'reminder'): void {
  if (!ac) return;
  try {
    const now = ac.currentTime;
    const notes = kind === 'reminder'
      ? [
          { freq: 523.25, at: 0, dur: 0.32, gain: 0.12 },
          { freq: 392.0, at: 0.42, dur: 0.42, gain: 0.1 },
        ]
      : [
          { freq: 880, at: 0, dur: 0.14, gain: 0.32 },
          { freq: 1174.66, at: 0.13, dur: 0.18, gain: 0.28 },
        ];
    for (const note of notes) {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.value = note.freq;
      gain.gain.setValueAtTime(0, now + note.at);
      gain.gain.linearRampToValueAtTime(note.gain, now + note.at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.at + note.dur);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now + note.at);
      osc.stop(now + note.at + note.dur + 0.02);
    }
  } catch { /* audio blocked */ }
}

function playWidgetTone(ctx: RenderCtx, kind: 'message' | 'reminder'): void {
  try {
    if (!ctx.audio) primeAudio(ctx);
    const ac = ctx.audio;
    if (!ac) {
      ctx.pendingTone = kind;
      showSoundPrompt(ctx);
      return;
    }
    // Autoplay fallback: with no prior user gesture the context stays
    // suspended. Remember the pending chime, surface the unlock prompt, and
    // replay the tone as soon as a gesture unlocks audio.
    if (ac.state === 'suspended') {
      ctx.pendingTone = kind;
      showSoundPrompt(ctx);
      void Promise.resolve(ac.resume())
        .then(() => {
          if (ctx.audio?.state === 'running') unlockWidgetAudio(ctx);
          else showSoundPrompt(ctx);
        })
        .catch(() => showSoundPrompt(ctx));
      return;
    }
    if (ac.state === 'running') {
      ctx.audioUnlocked = true;
      hideSoundPrompt(ctx);
    }
    scheduleWidgetTone(ac, kind);
  } catch {
    ctx.pendingTone = kind;
    showSoundPrompt(ctx);
  }
}

function maybeWidgetReminder(ctx: RenderCtx): void {
  if (ctx.unread <= 0 || isActivelyViewing(ctx)) return;
  if (!ctx.reminderAt) ctx.reminderAt = Date.now();
  if (Date.now() - ctx.reminderAt >= WIDGET_REMINDER_MS) {
    playWidgetTone(ctx, 'reminder');
    ctx.reminderAt = Date.now();
  }
}

// ── Reply polling: agent answers arrive here ──────────────────────────────

function startPolling(ctx: RenderCtx): void {
  if (ctx.pollTimer !== null) return;
  const tick = async () => {
    if (ctx.destroyed) return;
    if (ctx.root.host && !ctx.root.host.isConnected) {
      ctx.destroyed = true;
      if (ctx.pollTimer !== null) window.clearInterval(ctx.pollTimer);
      ctx.pollTimer = null;
      return;
    }
    if (!ctx.visitorToken) return;
    const state = await fetchConversationState(ctx.cfg, ctx.visitorToken);
    if (state === 'invalid') {
      // Token expired/revoked: reset to a fresh pre-chat (visitor identity
      // stays prefilled from the restored session).
      clearSession(ctx);
      ctx.visitorToken = null;
      ctx.conversationId = null;
      ctx.started = false;
      ctx.messages = [];
      ctx.seenIds.clear();
      ctx.view = 'main';
      if (ctx.opened) render(ctx);
      return;
    }
    if (!ctx.destroyed) maybeWidgetReminder(ctx);
    if (!state || ctx.destroyed) return;
    // Defensive: a malformed poll payload must never throw inside the timer.
    const polled = state as Partial<typeof state>;
    if (!Array.isArray(polled.messages)) return;
    ctx.options = polled.options ?? ctx.options;
    ctx.el.videoBtn.classList.toggle('ccx-hidden', !polled.videoMeetingId);
    ctx.el.callBtn.classList.toggle('ccx-hidden', Boolean(polled.videoMeetingId) || polled.callRequestStatus === 'ringing');
    const newAgentReplies = mergePolledMessages(ctx, polled.messages);
    if (newAgentReplies > 0) {
      // Chime on every new agent reply (visible or background tab).
      primeAudio(ctx);
      playWidgetTone(ctx, 'message');
      if (!isActivelyViewing(ctx) && !ctx.reminderAt) ctx.reminderAt = Date.now();
    }
    if (isActivelyViewing(ctx) && ctx.unread > 0) markWidgetSeen(ctx);
    if (ctx.view === 'main') {
      // Agent resolved => show "resolved" state; if CSAT is enabled and not
      // rated yet, replace the thread with the survey + Start new chat.
      const resolvedNow = polled.status === 'resolved';
      if (resolvedNow && !ctx.ended) {
        ctx.ended = true;
        ctx.csatAvailable = polled.csatAvailable === true && polled.csatSubmitted !== true;
        ctx.csatMessage = polled.csatMessage;
        if (ctx.csatAvailable) {
          ctx.view = 'ended';
          renderEndedView(ctx, 'This chat was resolved by our team. Thanks for chatting with us!');
          return;
        }
        ctx.el.input.placeholder = 'Conversation resolved — send a message to reopen';
      } else if (!resolvedNow && ctx.ended) {
        ctx.ended = false;
        ctx.el.input.placeholder = 'Type your message…';
      }
    }
    updateAttachVisibility(ctx);
    if (ctx.view === 'main' && ctx.started) renderThread(ctx);
  };
  void tick();
  // Agent replies land in the widget within ~2s instead of waiting for the
  // old 8s poll cadence.
  ctx.pollTimer = window.setInterval(() => void tick(), 2000);
}

function mergePolledMessages(ctx: RenderCtx, incoming: Array<{ id: string; direction: 'in' | 'out'; body: string; at: string; system?: boolean; attachments?: WidgetAttachment[] }>): number {
  if (!Array.isArray(incoming)) return 0;
  const viewing = isActivelyViewing(ctx);
  let newAgentReplies = 0;
  for (const m of incoming) {
    if (m.system) continue;
    if (ctx.seenIds.has(m.id)) {
      // A poll after an attachment storage update can carry attachments for a
      // message we already rendered — attach them without duplicating.
      if (Array.isArray(m.attachments) && m.attachments.length > 0) {
        const existing = ctx.messages.find((v) => v.id === m.id);
        if (existing && !(existing.attachments?.length)) existing.attachments = m.attachments;
      }
      continue;
    }
    ctx.seenIds.add(m.id);
    const attachments = Array.isArray(m.attachments) ? m.attachments : undefined;
    if (m.direction === 'out') {
      // Own message echoed back: link the optimistic bubble instead of duplicating.
      const local = ctx.messages.find((v) => v.id.startsWith('local-') && v.body === m.body);
      if (local) {
        local.id = m.id;
        if (attachments?.length) local.attachments = attachments;
        continue;
      }
      ctx.messages.push({ id: m.id, direction: 'out', body: m.body, queued: false, at: m.at, ...(attachments?.length ? { attachments } : {}) });
    } else {
      const body = m.body || (attachments ?? []).map((a) => `📎 ${a.name ?? 'attachment'}`).join('\n');
      ctx.messages.push({ id: m.id, direction: 'in', body, queued: false, at: m.at, ...(attachments?.length ? { attachments } : {}) });
      newAgentReplies += 1;
      if (!viewing) {
        ctx.unread += 1;
        ctx.el.badge.textContent = String(ctx.unread);
        ctx.el.badge.classList.remove('ccx-hidden');
      }
    }
  }
  return newAgentReplies;
}

// ── Help articles (knowledge base in-widget) ──────────────────────────────

async function openArticles(ctx: RenderCtx): Promise<void> {
  ctx.view = 'articles';
  if (!ctx.articles) {
    ctx.el.body.replaceChildren(makeEl('div', 'ccx-form-sub', 'Loading help articles…'));
    ctx.articles = await fetchWidgetArticles(ctx.cfg);
  }
  renderArticlesList(ctx);
}

function backToMain(ctx: RenderCtx): void {
  ctx.view = 'main';
  render(ctx);
}

function renderArticlesList(ctx: RenderCtx): void {
  const wrap = document.createElement('div');
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'ccx-help-link';
  back.textContent = '← Back to chat';
  back.addEventListener('click', () => backToMain(ctx));
  wrap.appendChild(back);
  const title = document.createElement('div');
  title.className = 'ccx-form-title';
  title.textContent = 'Help articles';
  wrap.appendChild(title);
  if (!ctx.articles || ctx.articles.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'ccx-form-sub';
    empty.textContent = 'No help articles yet — ask us anything in the chat.';
    wrap.appendChild(empty);
  } else {
    for (const a of ctx.articles) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'ccx-article-row';
      const cat = document.createElement('span');
      cat.className = 'ccx-article-cat';
      cat.textContent = a.category;
      const name = document.createElement('span');
      name.textContent = a.title;
      row.append(cat, name);
      row.addEventListener('click', () => renderArticleView(ctx, a));
      wrap.appendChild(row);
    }
  }
  ctx.el.body.replaceChildren(wrap);
}

function renderArticleView(ctx: RenderCtx, article: WidgetArticle): void {
  ctx.view = 'article';
  const wrap = document.createElement('div');
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'ccx-help-link';
  back.textContent = '← All articles';
  back.addEventListener('click', () => { ctx.view = 'articles'; renderArticlesList(ctx); });
  const title = document.createElement('div');
  title.className = 'ccx-form-title';
  title.textContent = article.title;
  const body = document.createElement('div');
  body.className = 'ccx-article-body';
  body.textContent = article.body;
  wrap.append(back, title, body);
  ctx.el.body.replaceChildren(wrap);
}

// ── End chat / continue by email ──────────────────────────────────────────

function renderEmailView(ctx: RenderCtx): void {
  const wrap = document.createElement('div');
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'ccx-help-link';
  back.textContent = '← Back to chat';
  back.addEventListener('click', () => backToMain(ctx));
  const title = document.createElement('div');
  title.className = 'ccx-form-title';
  title.textContent = 'Continue by email';
  const storedEmail = (ctx.visitor.email ?? '').trim();
  const hasStoredEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(storedEmail);
  const sub = document.createElement('div');
  sub.className = 'ccx-form-sub';
  sub.textContent = hasStoredEmail
    ? 'Verify the email you shared and we’ll send the full conversation there so you can reply and continue.'
    : 'If this can’t be solved right now, leave your email and we’ll continue there.';
  const form = document.createElement('form');
  form.className = 'ccx-prechat';
  let manual = !hasStoredEmail;
  let busy = false;

  const paint = () => {
    if (!manual && hasStoredEmail) {
      const verify = makeEl('div', 'ccx-email-verify');
      verify.dataset.testid = 'transfer-email-verify';
      verify.append(
        makeEl('div', 'ccx-email-verify__label', 'Email you shared'),
        makeEl('div', 'ccx-email-verify__value', storedEmail),
        makeEl('div', 'ccx-email-verify__hint', 'We\u2019ll send the full conversation here and open an email thread so you can reply to continue.'),
      );
      const submit = makeEl('button', 'ccx-send', 'Verify & continue by email');
      submit.type = 'submit';
      submit.style.width = '100%';
      submit.dataset.act = 'transfer-submit';
      const change = makeEl('button', 'ccx-help-link', 'Use a different email');
      change.type = 'button';
      change.dataset.act = 'change-email';
      change.addEventListener('click', () => { manual = true; paint(); });
      form.replaceChildren(verify, submit, change);
    } else {
      const emailField = makeEl('div', 'ccx-field');
      const emailLabel = makeEl('label', undefined, 'Email address *');
      emailLabel.htmlFor = 'ccx-transfer-email';
      const emailInput = makeEl('input', 'ccx-input');
      emailInput.id = 'ccx-transfer-email';
      emailInput.type = 'email';
      emailInput.autocomplete = 'off';
      emailInput.placeholder = 'jane@example.com';
      emailInput.value = storedEmail;
      emailField.append(emailLabel, emailInput);
      const nameField = makeEl('div', 'ccx-field');
      const nameLabel = makeEl('label', undefined, 'Your name');
      nameLabel.htmlFor = 'ccx-transfer-name';
      const nameInput = makeEl('input', 'ccx-input');
      nameInput.id = 'ccx-transfer-name';
      nameInput.type = 'text';
      nameInput.autocomplete = 'off';
      nameInput.value = ctx.visitor.name ?? '';
      nameField.append(nameLabel, nameInput);
      const submitBtn = makeEl('button', 'ccx-send', 'Continue by email');
      submitBtn.type = 'submit';
      submitBtn.style.width = '100%';
      submitBtn.dataset.act = 'transfer-submit';
      form.replaceChildren(emailField, nameField, submitBtn);
      if (hasStoredEmail) {
        const verifyBtn = makeEl('button', 'ccx-help-link', `Use the email you shared (${storedEmail})`);
        verifyBtn.type = 'button';
        verifyBtn.dataset.act = 'verify-email';
        verifyBtn.addEventListener('click', () => { manual = false; paint(); });
        form.append(verifyBtn);
      }
    }
  };
  paint();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return;
    const email = manual
      ? ((form.querySelector('#ccx-transfer-email') as HTMLInputElement | null)?.value ?? '').trim()
      : storedEmail;
    const enteredName = manual
      ? ((form.querySelector('#ccx-transfer-name') as HTMLInputElement | null)?.value ?? '').trim()
      : (ctx.visitor.name ?? '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      renderFormError(ctx, 'Please enter a valid email address.');
      return;
    }
    const submitBtn = form.querySelector('[data-act="transfer-submit"]') as HTMLButtonElement | null;
    busy = true;
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Sending transcript…'; }
    void (async () => {
      try {
        if (!ctx.visitorToken) throw new Error('No active chat to transfer — send a message first.');
        const res = await transferWidgetEmail(ctx.cfg, ctx.visitorToken, email, enteredName || undefined);
        ctx.ended = true;
        ctx.view = 'ended';
        ctx.csatAvailable = false;
        ctx.csatMessage = undefined;
        persistSession(ctx);
        renderEndedView(
          ctx,
          res.emailSent
            ? (res.emailTicketCreated
              ? `We emailed the full conversation to ${email} and opened an email ticket — reply to that email to continue.`
              : `We emailed the full conversation to ${email} — reply to that email to continue.`)
            : `We saved your email (${email}) for the team to continue the conversation by email.`,
        );
      } catch (err) {
        busy = false;
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = manual ? 'Continue by email' : 'Verify & continue by email'; }
        renderFormError(ctx, err instanceof Error ? err.message : 'Could not transfer to email');
      }
    })();
  });
  wrap.append(back, title, sub, form);
  ctx.el.body.replaceChildren(wrap);
}

async function endChat(ctx: RenderCtx): Promise<void> {
  if (ctx.visitorToken) {
    const res = await endWidgetChat(ctx.cfg, ctx.visitorToken);
    ctx.csatAvailable = res.csatAvailable === true;
    ctx.csatMessage = undefined;
  }
  ctx.ended = true;
  ctx.view = 'ended';
  renderEndedView(ctx, 'This chat has ended. Thanks for reaching out — start a new chat any time.');
}

function renderEndedView(ctx: RenderCtx, message: string): void {
  const wrap = document.createElement('div');
  wrap.className = 'ccx-ended';
  const text = document.createElement('div');
  text.className = 'ccx-form-sub';
  text.textContent = message;
  const again = document.createElement('button');
  again.type = 'button';
  again.className = 'ccx-send ccx-ended__again';
  again.style.width = '100%';
  again.textContent = 'Start a new chat';
  again.addEventListener('click', () => {
    clearSession(ctx);
    ctx.messages = [];
    ctx.seenIds.clear();
    ctx.unread = 0;
    ctx.reminderAt = 0;
    ctx.ended = false;
    ctx.csatAvailable = false;
    ctx.csatMessage = undefined;
    ctx.visitorToken = null;
    ctx.conversationId = null;
    ctx.started = false;
    ctx.visitor = {};
    ctx.pendingFiles = [];
    ctx.options = { allowAttachments: false, allowScreenShare: false };
    ctx.view = 'main';
    ctx.el.composer.classList.add('ccx-hidden');
    ctx.el.actions.classList.add('ccx-hidden');
    renderAttachChips(ctx);
    render(ctx);
  });
  wrap.appendChild(text);
  if (ctx.csatAvailable && ctx.visitorToken) {
    const csatWrap = document.createElement('div');
    csatWrap.className = 'ccx-csat';
    const csatLabel = document.createElement('div');
    csatLabel.className = 'ccx-form-sub';
    const baseLabel = ctx.csatMessage
      ? `${ctx.csatMessage.replace(/[.:\s]+$/, '')} — tap a star to rate this chat.`
      : 'How did we do? Tap a star to rate this chat.';
    csatLabel.textContent = baseLabel;
    const stars = document.createElement('div');
    stars.className = 'ccx-csat-stars';
    let chosen = 0;
    const starBtns: HTMLButtonElement[] = [];
    for (let n = 1; n <= 5; n += 1) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ccx-csat-star';
      b.textContent = '★';
      b.setAttribute('aria-label', `Rate ${n} of 5`);
      b.addEventListener('click', () => {
        chosen = n;
        starBtns.forEach((x, i) => x.classList.toggle('ccx-on', i < n));
      });
      starBtns.push(b);
      stars.appendChild(b);
    }
    const feedback = document.createElement('textarea');
    feedback.className = 'ccx-input ccx-csat-feedback';
    feedback.rows = 3;
    feedback.setAttribute('autocomplete', 'off');
    feedback.placeholder = 'Anything we should know? (optional)';
    const submit = document.createElement('button');
    submit.type = 'button';
    submit.className = 'ccx-send';
    submit.style.width = '100%';
    submit.textContent = 'Submit rating';
    submit.addEventListener('click', () => {
      void (async () => {
        if (!chosen) { csatLabel.textContent = 'Pick a star rating first.'; return; }
        const ok = await rateWidgetChat(ctx.cfg, ctx.visitorToken!, chosen, feedback.value.trim() || undefined);
        csatWrap.replaceChildren();
        const done = document.createElement('div');
        done.className = 'ccx-form-sub';
        done.textContent = ok ? 'Thanks for your rating!' : 'Could not save rating — please try again.';
        csatWrap.appendChild(done);
      })();
    });
    csatWrap.append(csatLabel, stars, feedback, submit);
    wrap.appendChild(csatWrap);
  }
  // Start-new-chat always sits at the bottom after the survey.
  wrap.appendChild(again);
  ctx.el.body.replaceChildren(wrap);
  ctx.el.composer.classList.add('ccx-hidden');
  ctx.el.actions.classList.add('ccx-hidden');
}

async function flushQueued(ctx: RenderCtx): Promise<void> {
  await flushQueue(ctx.cfg.siteKey, async (msg: QueuedWidgetMessage) => {
    const res = await postWidgetMessage(ctx.cfg, {
      siteKey: msg.siteKey,
      visitor: msg.visitor,
      body: msg.body,
    });
    ctx.conversationId = res.conversation_id;
    if (res.visitorToken) ctx.visitorToken = res.visitorToken;
    ctx.seenIds.add(res.message_id);
    persistSession(ctx);
    startPolling(ctx);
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

async function requestCallFromWidget(ctx: RenderCtx): Promise<void> {
  if (!ctx.visitorToken) return;
  try {
    ctx.el.status.textContent = 'Requesting a call…';
    await requestWidgetCall(ctx.cfg, ctx.visitorToken);
    ctx.el.status.textContent = 'Call requested — our team will join shortly. Click “Join video call” when ready.';
    ctx.el.callBtn.classList.add('ccx-hidden');
  } catch (err) {
    ctx.el.status.textContent = err instanceof Error ? err.message : 'Could not request a call';
  }
}

async function joinVideoFromWidget(ctx: RenderCtx): Promise<void> {
  if (!ctx.visitorToken) return;
  try {
    const { authToken } = await joinWidgetVideoCall(ctx.cfg, ctx.visitorToken);
    const { buildRealtimeKitJoinHtml } = await import('./joinHtml');
    const blob = new Blob([buildRealtimeKitJoinHtml(authToken)], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const win = window.open(url, '_blank');
    if (!win) {
      ctx.el.status.textContent = 'Popup blocked — allow popups to join the video call.';
    }
  } catch (err) {
    ctx.el.status.textContent = err instanceof Error ? err.message : 'Could not join the video call';
  }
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