/**
 * Help Centre — guides, support channels and quick diagnostics.
 * Static content page; keeps the real support contacts + links into the
 * pages where each topic is actually handled.
 */
import type { ReactNode } from 'react';
import './pages.css';

export interface HelpPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

const GUIDES: { title: string; body: ReactNode; link?: { label: string; href: string } }[] = [
  {
    title: 'Connect your first channel',
    body: 'Open Channels, pick a platform and connect. WhatsApp, Facebook and Instagram use Meta OAuth — nothing to paste. Telegram uses a bot token from @BotFather.',
    link: { label: 'Go to Channels', href: '#/channels' },
  },
  {
    title: 'Manage OAuth apps & callbacks',
    body: 'App IDs, secrets and callback URLs for Meta, Google and WhatsApp live in OAuth Services. Tokens are stored server-side; users never handle them.',
    link: { label: 'Go to OAuth Services', href: '#/services' },
  },
  {
    title: 'Broadcast to a segment',
    body: 'Create a Campaign, pick a channel and a segment (a tag group) and send a template or a fresh message. Results show sent / failed per recipient.',
    link: { label: 'Go to Campaigns', href: '#/campaigns' },
  },
  {
    title: 'Template messages & approvals',
    body: 'WhatsApp templates are created in Message Templates and reviewed by Meta — the approval status (PENDING / APPROVED / REJECTED) shows right there.',
    link: { label: 'Go to Message Templates', href: '#/templates' },
  },
  {
    title: 'Organise with tags',
    body: 'Tags & Labels groups conversations for routing, filtering and campaign segments.',
    link: { label: 'Go to Tags & Labels', href: '#/labels' },
  },
  {
    title: 'Phone, QA & AI setup',
    body: 'Admins connect Twilio in server env, add a business number on Phone & QA, assign the QA Reviewer role in Teams, and configure OpenAI for transcription and AI replies. Agents only see their own QA score and note; reviewers score calls from the QA Reviews tab.',
    link: { label: 'Open Phone & QA', href: '#/phone' },
  },
];

export function HelpPage(_props: HelpPageProps) {
  return (
    <div className="ccx-templates ccx-page">
      <div className="ccx-page__header" data-testid="ccx-templates-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Help Centre</h1>
          <p className="ccx-page__desc">Guides for the things teams actually ask.</p>
        </div>
      </div>
    <div className="ccx-help" data-testid="help-content">
      <h2 className="ccx-templates__wa-title">Help Centre</h2>
        <p className="ccx-channels__cred-desc">
        Guides for the things teams actually ask. Anything else — support is one message away.
      </p>
      <div className="ccx-help__grid">
        {GUIDES.map((g) => (
          <div className="ccx-help__card" key={g.title} data-testid="help-card">
            <h3 className="ccx-help__card-title">{g.title}</h3>
            <p className="ccx-help__card-body">{g.body}</p>
            {g.link && (
              <a className="ccx-help__link" href={g.link.href}>{g.link.label} →</a>
            )}
          </div>
        ))}
      </div>
      <div className="ccx-help__contact" data-testid="help-contact">
        <h3 className="ccx-help__card-title">Still stuck?</h3>
        <p className="ccx-help__card-body">
          Email <a className="ccx-help__link" href="mailto:support@bluespace.ng">support@bluespace.ng</a> or start a chat
          from any conversation view. Production status and release notes ship with every deploy.
        </p>
      </div>
    </div>
  </div>
  );
}
