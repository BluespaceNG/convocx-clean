// ConvoCX app shell — side navigation config (CON-853).
// Nav sections + items, role-gated per the RBAC permission model (CON-833):
// agents see inbox + contacts + reports + help; workspace admins and super
// admins additionally see teams, channels, templates, settings and billing.
// Icons are inline stroke SVGs (24px, currentColor) matching the mockup.

import type { ReactNode } from 'react';
import { isAllPostBundleHost } from '../brand/hostMode';

export type AgentRole = string | null | undefined;

export interface ShellNavItem {
  name: string;
  label: string;
  href: string;
  icon: ReactNode;
  /** Item requires workspace-admin (or above) role. */
  adminOnly?: boolean;
  /** Item requires the platform super-admin role (Services, Super Admin console). */
  superAdminOnly?: boolean;
  /** External cross-app link (full navigation, never handled by the hash router). */
  external?: boolean;
  /** Only shown on the AllPost bundle host (inbox.allpost.co). */
  bundleOnly?: boolean;
}

export interface ShellNavSection {
  title: string;
  items: ShellNavItem[];
}

const svg = (children: ReactNode): ReactNode => (
  <svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {children}
  </svg>
);

// Icons: the exact Heroicons (v2, 24 outline, stroke 1.5) AllPost ships —
// same glyph set as the AllPost sidebar, rendered at 20px.
export const NAV_ICONS = {
  inbox: svg(<path d="m7.875 14.25 1.214 1.942a2.25 2.25 0 0 0 1.908 1.058h2.006c.776 0 1.497-.4 1.908-1.058l1.214-1.942M2.41 9h4.636a2.25 2.25 0 0 1 1.872 1.002l.164.246a2.25 2.25 0 0 0 1.872 1.002h2.092a2.25 2.25 0 0 0 1.872-1.002l.164-.246A2.25 2.25 0 0 1 16.954 9h4.636M2.41 9a2.25 2.25 0 0 0-.16.832V12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 12V9.832c0-.287-.055-.57-.16-.832M2.41 9a2.25 2.25 0 0 1 .382-.632l3.285-3.832a2.25 2.25 0 0 1 1.708-.786h8.43c.657 0 1.281.287 1.709.786l3.284 3.832c.163.19.291.404.382.632M4.5 20.25h15A2.25 2.25 0 0 0 21.75 18v-2.625c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125V18a2.25 2.25 0 0 0 2.25 2.25Z" />),
  growth: svg(<><path d="M2.25 18L9 11.25l4.306 4.307a11.95 11.95 0 0 1 5.814-5.518l2.74-1.22m0 0l-5.94-2.28m5.94 2.28l-2.28 5.941" /></>),
  contacts: svg(<path d="M15 19.128a9.38 9.38 0 0 0 2.625.372 9.337 9.337 0 0 0 4.121-.952 4.125 4.125 0 0 0-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 0 1 8.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0 1 11.964-3.07M12 6.375a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0Zm8.25 2.25a2.625 2.625 0 1 1-5.25 0 2.625 2.625 0 0 1 5.25 0Z" />),
  tasks: svg(<><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>),
  phone: svg(<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />),
  aiAssistant: svg(<><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" /><path d="M19 15l.9 2.4L22 18.3l-2.1.9L19 21l-.9-1.8-2.1-.9 2.1-.9L19 15z" /></>),
  teams: svg(<path d="M18 18.72a9.094 9.094 0 0 0 3.741-.479 3 3 0 0 0-4.682-2.72m.94 3.198.001.031c0 .225-.012.447-.037.666A11.944 11.944 0 0 1 12 21c-2.17 0-4.207-.576-5.963-1.584A6.062 6.062 0 0 1 6 18.719m12 0a5.971 5.971 0 0 0-.941-3.197m0 0A5.995 5.995 0 0 0 12 12.75a5.995 5.995 0 0 0-5.058 2.772m0 0a3 3 0 0 0-4.681 2.72 8.986 8.986 0 0 0 3.74.477m.94-3.197a5.971 5.971 0 0 0-.94 3.197M15 6.75a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm6 3a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Zm-13.5 0a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Z" />),
  reports: svg(<path d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z" />),
  templates: svg(<path d="M3.75 6A2.25 2.25 0 0 1 6 3.75h2.25A2.25 2.25 0 0 1 10.5 6v2.25a2.25 2.25 0 0 1-2.25 2.25H6a2.25 2.25 0 0 1-2.25-2.25V6ZM3.75 15.75A2.25 2.25 0 0 1 6 13.5h2.25a2.25 2.25 0 0 1 2.25 2.25V18a2.25 2.25 0 0 1-2.25 2.25H6A2.25 2.25 0 0 1 3.75 18v-2.25ZM13.5 6a2.25 2.25 0 0 1 2.25-2.25H18A2.25 2.25 0 0 1 20.25 6v2.25A2.25 2.25 0 0 1 18 10.5h-2.25a2.25 2.25 0 0 1-2.25-2.25V6ZM13.5 15.75a2.25 2.25 0 0 1 2.25-2.25H18a2.25 2.25 0 0 1 2.25 2.25V18A2.25 2.25 0 0 1 18 20.25h-2.25A2.25 2.25 0 0 1 13.5 18v-2.25Z" />),
  channels: svg(<path d="M12 21a9.004 9.004 0 0 0 8.716-6.747M12 21a9.004 9.004 0 0 1-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 0 1 7.843 4.582M12 3a8.997 8.997 0 0 0-7.843 4.582m15.686 0A11.953 11.953 0 0 1 12 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0 1 21 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0 1 12 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 0 1 3 12c0-1.605.42-3.113 1.157-4.418" />),
  labels: svg(<><path d="M9.568 3H5.25A2.25 2.25 0 0 0 3 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 0 0 5.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 0 0 9.568 3Z" /><path d="M6 6h.008v.008H6V6Z" /></>),
  knowledge: svg(<path d="M12 6.042A8.967 8.967 0 0 0 6 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 0 1 6 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 0 1 6-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0 0 18 18a8.967 8.967 0 0 0-6 2.292m0-14.25v14.25" />),
  csat: svg(<path d="M11.48 3.499a.562.562 0 0 1 1.04 0l2.125 5.111a.563.563 0 0 0 .475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 0 0-.182.557l1.285 5.385a.562.562 0 0 1-.84.61l-4.725-2.885a.562.562 0 0 0-.586 0L6.982 20.54a.562.562 0 0 1-.84-.61l1.285-5.386a.562.562 0 0 0-.182-.557l-4.204-3.602a.562.562 0 0 1 .321-.988l5.518-.442a.563.563 0 0 0 .475-.345L11.48 3.5Z" />),
  services: svg(<path d="M15.75 5.25a3 3 0 0 1 3 3m3 0a6 6 0 0 1-7.029 5.912c-.563-.097-1.159.026-1.563.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.818c0-.597.237-1.17.659-1.591l6.499-6.499c.404-.404.527-1 .43-1.563A6 6 0 1 1 21.75 8.25Z" />),
  canned: svg(<path d="M8.625 9.75a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H8.25m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H12m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0h-.375m-13.5 3.01c0 1.6 1.123 2.994 2.707 3.227 1.087.16 2.185.283 3.293.369V21l4.184-4.183a1.14 1.14 0 0 1 .778-.332 48.294 48.294 0 0 0 5.83-.498c1.585-.233 2.708-1.626 2.708-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0 0 12 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018Z" />),
  notifications: svg(<path d="M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0" />),
  help: svg(<path d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 5.25h.008v.008H12v-.008Z" />),
  settings: svg(<><path d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28Z" /><path d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" /></>),
  billing: svg(<path d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 0 0 2.25-2.25V6.75A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25v10.5A2.25 2.25 0 0 0 4.5 19.5Z" />),
  campaigns: svg(<><path d="M3 11l18-7v18l-18-7v-4z" /><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" /></>),
  integrations: svg(<path d="M13.5 6H5.25A2.25 2.25 0 0 0 3 8.25v10.5A2.25 2.25 0 0 0 5.25 21h10.5A2.25 2.25 0 0 0 18 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />),
  brandvoice: svg(<path d="M12 3v18m0-18a9 9 0 0 1 9 9m-9-9a9 9 0 0 0-9 9m9-4c1.5 0 3-.5 3-2.5S13.5 7 12 7m0 10c1.5 0 3-.5 3-2.5" />),
  webhooks: svg(<path d="M12 3l8 3v5c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10V6l8-3z" />),
  audit: svg(<><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" /><rect x="9" y="3" width="6" height="4" rx="1" /><path d="M9 12h6M9 16h4" /></>),
  shield: svg(<path d="M12 3l8 3v5c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10V6l8-3z" />),
  allpost: svg(<path d="M13.5 6H5.25A2.25 2.25 0 0 0 3 8.25v10.5A2.25 2.25 0 0 0 5.25 21h10.5A2.25 2.25 0 0 0 18 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />),
} as const;

const ADMIN_ROLES = ['workspace_admin', 'super_admin_s1', 'super_admin_s2'];

/**
 * AllPost (AllPost) home for the bundle back-nav (PRD B-1.3, OQ-3).
 * Static today so it works with zero backend changes; M2 SSO follow-up will
 * derive this per workspace (subdomain + return-URL context).
 */
export const ALLPOST_URL = 'https://app.allpost.co';

export function isAdminRole(role: AgentRole): boolean {
  return !!role && ADMIN_ROLES.includes(role);
}

export const QA_REVIEWER_ROLE = 'qa_reviewer';

export function isQaReviewerRole(role: AgentRole): boolean {
  return role === QA_REVIEWER_ROLE;
}

/** QA review access: workspace/super admins, QA Reviewers, or a custom role
 *  whose permissions include `qa.review`. */
export function canReviewQa(role: AgentRole, permissions?: string[] | null): boolean {
  if (isAdminRole(role) || isQaReviewerRole(role)) return true;
  return (permissions ?? []).includes('qa.review');
}

/** Optional workspace modules (keys match backend workspaceModules.ts).
 *  Disabled modules are hidden from nav; deep links fall back to Inbox. */
export const MODULE_LABELS: Array<{ key: string; label: string; description: string }> = [
  { key: 'growth', label: 'Growth Agent', description: 'Lead research, outbound sequences, calendar, bookings and Growth insights.' },
  { key: 'phone', label: 'Phone & QA', description: 'Business phone numbers, outbound calls, recordings, transcripts and QA reviews.' },
  { key: 'ai', label: 'AI assistant & Brand Voice', description: 'AI reply assistance, Brand Voice, learned memories and AI usage.' },
  { key: 'campaigns', label: 'Campaigns & broadcasts', description: 'Bulk template/broadcast campaigns to conversation segments.' },
  { key: 'automations', label: 'Automations', description: 'Inbound routing rules by keywords, tone and channel.' },
  { key: 'webhooks', label: 'Outgoing webhooks', description: 'Push conversation, campaign and channel events to external systems.' },
  { key: 'knowledge', label: 'Knowledge Base', description: 'Shared help-centre answers used by AI and agents.' },
  { key: 'templates', label: 'Message Templates', description: 'Saved replies, message templates and WhatsApp template approval.' },
  { key: 'labels', label: 'Tags & Labels', description: 'Conversation tags and label management.' },
  { key: 'tasks', label: 'Tasks & follow-ups', description: 'CRM tasks, due dates and follow-ups attached to contacts.' },
  { key: 'reports', label: 'Reports & CSAT', description: 'Conversation analytics, agent/team performance and CSAT surveys.' },
  { key: 'audit', label: 'Audit Log', description: 'Workspace security trail of admin and safety-sensitive actions.' },
  { key: 'apps', label: 'Apps & integrations', description: 'Connected business apps, payments, e-commerce and lead-capture webhooks.' },
];

export const MODULE_KEYS = MODULE_LABELS.map((m) => m.key);

/** Route/nav name → optional module key. */
export function moduleForRoute(name: string): string | null {
  const map: Record<string, string> = {
    growth: 'growth',
    phone: 'phone',
    'ai-assistant': 'ai',
    ai: 'ai',
    brandvoice: 'ai',
    campaigns: 'campaigns',
    automations: 'automations',
    webhooks: 'webhooks',
    knowledge: 'knowledge',
    templates: 'templates',
    canned: 'templates',
    labels: 'labels',
    tasks: 'tasks',
    reports: 'reports',
    audit: 'audit',
    integrations: 'apps',
  };
  return map[name] ?? null;
}

const SUPER_ADMIN_ROLES = ['super_admin_s1', 'super_admin_s2'];

export function isSuperAdminRole(role: AgentRole): boolean {
  return !!role && SUPER_ADMIN_ROLES.includes(role);
}

export const NAV_SECTIONS: ShellNavSection[] = [
  {
    title: 'Workspace',
    items: [
      { name: 'inbox', label: 'Inbox', href: '#/inbox', icon: NAV_ICONS.inbox },
      { name: 'growth', label: 'Growth', href: '#/growth', icon: NAV_ICONS.growth },
      { name: 'contacts', label: 'Contacts & CRM', href: '#/contacts', icon: NAV_ICONS.contacts },
      { name: 'tasks', label: 'Tasks', href: '#/tasks', icon: NAV_ICONS.tasks },
      { name: 'phone', label: 'Phone & QA', href: '#/phone', icon: NAV_ICONS.phone },
      { name: 'ai-assistant', label: 'AI', href: '#/ai', icon: NAV_ICONS.aiAssistant, adminOnly: true },
      { name: 'reports', label: 'Reports', href: '#/reports', icon: NAV_ICONS.reports },
      { name: 'notifications', label: 'Notifications', href: '#/notifications', icon: NAV_ICONS.notifications },
      // Bundle back-nav (Option A): cross-app link to AllPost. Absolute URL so
      // the hash router never intercepts it; visible to every role (agents too)
      // because every inbox user needs a way home. Never depends on AllPost files.
      { name: 'allpost', label: 'AllPost', href: ALLPOST_URL, icon: NAV_ICONS.allpost, external: true, bundleOnly: true },
    ],
  },
  {
    // Consolidated manage section (menu-count minimisation without losing
    // features): Canned Responses live as a tab in Message Templates, CSAT
    // is a section inside Reports, and OAuth Services + the Super Admin
    // console moved into the top-right Admin Console.
    title: 'Manage',
    items: [
      { name: 'channels', label: 'Channels', href: '#/channels', icon: NAV_ICONS.channels, adminOnly: true },
      { name: 'templates', label: 'Message Templates', href: '#/templates', icon: NAV_ICONS.templates, adminOnly: true },
      { name: 'labels', label: 'Tags & Labels', href: '#/labels', icon: NAV_ICONS.labels, adminOnly: true },
      { name: 'campaigns', label: 'Campaigns', href: '#/campaigns', icon: NAV_ICONS.campaigns, adminOnly: true },
      { name: 'knowledge', label: 'Knowledge Base', href: '#/knowledge', icon: NAV_ICONS.knowledge, adminOnly: true },
      { name: 'automations', label: 'Automations', href: '#/automations', icon: NAV_ICONS.knowledge, adminOnly: true },
      { name: 'webhooks', label: 'Webhooks', href: '#/webhooks', icon: NAV_ICONS.webhooks, adminOnly: true },
      { name: 'audit', label: 'Audit Log', href: '#/audit', icon: NAV_ICONS.audit, adminOnly: true },
      { name: 'integrations', label: 'Apps', href: '#/integrations', icon: NAV_ICONS.integrations, adminOnly: true },
    ],
  },
  {
    title: 'Support',
    items: [
      { name: 'help', label: 'Help Centre', href: '#/help', icon: NAV_ICONS.help },
    ],
  },
];

/** Nav sections filtered by role (least-privilege). Super-admin-only pages
 *  (OAuth Services, the Super Admin console) stay hidden from workspace
 *  admins — those APIs would 403 with 'Super admin access required'.
 *  QA Reviewers are a focused role: only Phone & QA (plus help/back-nav). */
export function visibleNavSections(role: AgentRole, disabledModules?: string[] | null): ShellNavSection[] {
  const admin = isAdminRole(role);
  const superAdmin = isSuperAdminRole(role);
  const bundleHost = isAllPostBundleHost();
  const disabled = new Set((disabledModules ?? []).map((m) => String(m).toLowerCase()));
  const hostAllowed = (item: ShellNavItem) => !item.bundleOnly || bundleHost;
  const moduleAllowed = (item: ShellNavItem) => {
    const mod = moduleForRoute(item.name);
    return !mod || !disabled.has(mod);
  };
  if (isQaReviewerRole(role)) {
    const allowed = new Set(['phone', 'reports', 'notifications', 'help', 'allpost']);
    return NAV_SECTIONS.map((section) => ({
      ...section,
      items: section.items.filter((item) => allowed.has(item.name) && hostAllowed(item) && moduleAllowed(item)),
    })).filter((section) => section.items.length > 0);
  }
  return NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) =>
      hostAllowed(item) && moduleAllowed(item) && (item.superAdminOnly ? superAdmin : true) && (!item.adminOnly || admin)),
  })).filter((section) => section.items.length > 0);
}