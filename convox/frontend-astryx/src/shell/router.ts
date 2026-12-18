// ConvoCX app shell — lightweight hash router (CON-853).
// Hash-based so the statically served PWA never needs server rewrites; each
// route carries an SEO document title + meta description (updated on nav).

import { useEffect, useMemo, useState } from 'react';

export interface ShellRoute {
  name: string;
  /** Hash path, e.g. '/inbox' (no leading '#'). */
  path: string;
  /** Document title suffix (without the "— ConvoCX" brand). */
  title: string;
  description: string;
}

export const DEFAULT_ROUTE = 'inbox';

export const ROUTES: ShellRoute[] = [
  { name: 'inbox', path: '/inbox', title: 'Inbox', description: 'Unified inbox — all social, chat, web and email conversations in one place.' },
  { name: 'growth', path: '/growth', title: 'Growth Agent', description: 'AI lead research, qualification, approval-first outreach sequences and reply hand-off to Inbox.' },
  { name: 'contacts', path: '/contacts', title: 'Contacts & CRM', description: 'Contacts and CRM — people, organisations and deal context across every channel.' },
  { name: 'tasks', path: '/tasks', title: 'Tasks & Follow-ups', description: 'CRM tasks and follow-ups — due dates, owners and status across contacts.' },
  { name: 'phone', path: '/phone', title: 'Phone & QA', description: 'Business phone, call recordings, transcripts, AI summaries and QA review.' },
  { name: 'ai-assistant', path: '/ai-assistant', title: 'AI', description: 'AI assistant, Brand Voice, learned customer memories and AI usage in one hub.' },
  { name: 'ai', path: '/ai', title: 'AI', description: 'AI assistant, Brand Voice, learned customer memories and AI usage in one hub.' },
  { name: 'teams', path: '/teams', title: 'Teams', description: 'Teams and departments — manage your support team, roles and routing.' },
  { name: 'reports', path: '/reports', title: 'Reports', description: 'Reports and analytics — first response, resolution, volume and CSAT.' },
  { name: 'templates', path: '/templates', title: 'Message Templates', description: 'Message templates and canned responses for consistent replies.' },
  { name: 'canned', path: '/canned', title: 'Canned Responses', description: 'Canned responses — saved replies your team can drop into any conversation.' },
  { name: 'channels', path: '/channels', title: 'Channels', description: 'Channels and inboxes — connect WhatsApp, Messenger, Instagram, email, SMS and web chat.' },
  { name: 'labels', path: '/labels', title: 'Tags & Labels', description: 'Tags, labels and conversation organisation.' },
  { name: 'campaigns', path: '/campaigns', title: 'Campaigns', description: 'Broadcast a template message to a segment of conversations.' },
  { name: 'knowledge', path: '/knowledge', title: 'Knowledge Base', description: 'Knowledge base — shared answers and help-centre content.' },
  { name: 'automations', path: '/automations', title: 'Automations', description: 'Route incoming messages by content and tone to teams, agents, labels or resolution.' },
  { name: 'csat', path: '/csat', title: 'CSAT', description: 'Customer satisfaction surveys and feedback.' },
  { name: 'notifications', path: '/notifications', title: 'Notifications', description: 'Notifications and activity across your workspace.' },
  { name: 'help', path: '/help', title: 'Help Centre', description: 'Help Centre and support resources.' },
  { name: 'settings', path: '/settings', title: 'Settings', description: 'Workspace settings — profile, security, business hours and billing.' },
  { name: 'workspace', path: '/workspace', title: 'Workspace settings', description: 'Workspace details, team, subscription, usage, receipts and security.' },
  { name: 'my-settings', path: '/my-settings', title: 'My Settings', description: 'Your personal profile and password — separate from workspace settings.' },
  { name: 'enterprise', path: '/enterprise', title: 'Enterprise Console', description: 'Enterprise platform administration for super users.' },
  { name: 'billing', path: '/billing', title: 'Billing', description: 'Billing and plans.' },
  { name: 'api', path: '/api', title: 'API', description: 'Access tokens and developer API for your workspace.' },
  { name: 'services', path: '/services', title: 'Third Party Services', description: 'OAuth services configuration — connect provider apps and manage callbacks.' },
  { name: 'integrations', path: '/integrations', title: 'Apps', description: 'Connect your Shopify, WooCommerce, Paystack, Slack and other business apps to this workspace.' },
  { name: 'super', path: '/super', title: 'Super Admin', description: 'Platform administration — user impersonation and super admin stages.' },
  { name: 'brandvoice', path: '/brandvoice', title: 'AI · Brand Voice', description: 'Business identity, audience and tone — shapes AI reply suggestions.' },
  { name: 'webhooks', path: '/webhooks', title: 'Webhooks', description: 'Push conversation, campaign and channel events to your systems.' },
  { name: 'audit', path: '/audit', title: 'Audit Log', description: 'Workspace security trail — who changed what, when, and from where.' },
];

export function routeByName(name: string): ShellRoute {
  return ROUTES.find((r) => r.name === name) ?? ROUTES[0];
}

function readPath(): string {
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash || hash === '/') return `/${DEFAULT_ROUTE}`;
  // Strip query strings so OAuth return states (#/channels?meta=connected)
  // resolve to their page; pages that care read the raw hash themselves.
  const clean = hash.split('?')[0];
  return clean.startsWith('/') ? clean : `/${clean}`;
}

/** Current hash path + imperative navigation. */
export function useHashRoute(): { path: string; navigate: (to: string) => void } {
  const [path, setPath] = useState<string>(() => readPath());

  useEffect(() => {
    const onChange = () => setPath(readPath());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const navigate = useMemo(() => (to: string) => {
    const next = to.startsWith('#') ? to : `#${to}`;
    if (window.location.hash !== next) {
      window.location.hash = next;
    } else {
      // Same hash — still sync state (e.g. re-clicking the active nav item).
      setPath(readPath());
    }
  }, []);

  return { path, navigate };
}