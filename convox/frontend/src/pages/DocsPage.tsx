import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMediaQuery } from '../hooks/useMediaQuery';

type DocSection = 'getting-started' | 'channels' | 'collaboration' | 'automation' | 'billing' | 'api';

interface DocEntry {
  id: DocSection;
  label: string;
  content: React.ReactNode;
}

const docs: DocEntry[] = [
  {
    id: 'getting-started',
    label: 'Getting Started',
    content: (
      <>
        <h1>Getting Started</h1>
        <p>
          ConvoCX is a unified messaging inbox that brings all your customer conversations
          into one place. Connect your channels, invite your team, and start responding faster.
        </p>

        <h2>Create an Account</h2>
        <p>
          Visit the <Link to="/pricing">Pricing page</Link> and choose a plan. The Starter plan
          is free forever &mdash; no credit card required. Growth and Business plans include a
          14-day free trial.
        </p>
        <p>
          After signing up, you&apos;ll be redirected to your dashboard where you can start
          connecting channels.
        </p>

        <h2>Connect Your First Channel</h2>
        <p>
          From the dashboard, click <strong>Add Channel</strong> and select the platform you want
          to connect. ConvoCX supports:
        </p>
        <ul>
          <li>WhatsApp (via WhatsApp Business API)</li>
          <li>Telegram</li>
          <li>Email (SMTP/IMAP)</li>
          <li>Twitter / X</li>
          <li>Facebook Messenger</li>
          <li>Instagram</li>
        </ul>
        <p>
          Follow the authorization flow for each platform. Once connected, messages will
          start appearing in your unified inbox immediately.
        </p>

        <h2>Invite Your Team</h2>
        <p>
          Navigate to <strong>Settings &gt; Team</strong> and enter your teammates&apos; email
          addresses. They&apos;ll receive an invitation to join your ConvoCX workspace.
          Team member limits depend on your plan tier.
        </p>
      </>
    ),
  },
  {
    id: 'channels',
    label: 'Channels',
    content: (
      <>
        <h1>Channels</h1>
        <p>
          Channels are the communication platforms you connect to ConvoCX. Each channel
          type has its own setup process and capabilities.
        </p>

        <h2>Channel Limits</h2>
        <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
        <table>
          <thead>
            <tr>
              <th>Plan</th>
              <th>Channels</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>Starter</td><td>1</td></tr>
            <tr><td>Growth</td><td>5</td></tr>
            <tr><td>Business</td><td>Unlimited</td></tr>
          </tbody>
        </table>
        </div>

        <h2>WhatsApp</h2>
        <p>
          ConvoCX integrates with the WhatsApp Business API. You&apos;ll need a WhatsApp
          Business Account (WABA) and a verified phone number. Follow the in-app wizard
          to complete the connection.
        </p>

        <h2>Telegram</h2>
        <p>
          Connect a Telegram bot by providing your bot token from BotFather. Once connected,
          all messages sent to your bot will appear in ConvoCX.
        </p>

        <h2>Email</h2>
        <p>
          Connect email via SMTP/IMAP credentials. ConvoCX supports Gmail, Outlook, and any
          custom email provider. For Gmail, we recommend using an App Password.
        </p>

        <h2>Social Media</h2>
        <p>
          Twitter, Facebook, and Instagram channels are connected via OAuth. You&apos;ll be
          redirected to the platform for authorization, then returned to ConvoCX.
        </p>
      </>
    ),
  },
  {
    id: 'collaboration',
    label: 'Collaboration',
    content: (
      <>
        <h1>Team Collaboration</h1>
        <p>
          ConvoCX is built for teams. Assign conversations, leave internal notes, and
          work together to resolve customer inquiries.
        </p>

        <h2>Assigning Conversations</h2>
        <p>
          Click the <strong>Assign</strong> button on any conversation to route it to a
          specific team member. Assigned conversations appear in that user&apos;s personal
          queue.
        </p>

        <h2>Internal Notes</h2>
        <p>
          Use <strong>Internal Notes</strong> (the note icon in the composer) to leave
          comments visible only to your team. Customers never see internal notes.
        </p>

        <h2>Conversation Status</h2>
        <p>
          Mark conversations as <strong>Open</strong>, <strong>Pending</strong>, or
          <strong> Resolved</strong> to keep your team organized. Use filters to view
          conversations by status.
        </p>

        <h2>Collision Detection</h2>
        <p>
          ConvoCX shows when another team member is viewing or replying to the same
          conversation, preventing duplicate responses.
        </p>
      </>
    ),
  },
  {
    id: 'automation',
    label: 'Automation',
    content: (
      <>
        <h1>Automation</h1>
        <p>
          Speed up your workflow with automated routing, tagging, and canned responses.
        </p>

        <h2>Canned Responses</h2>
        <p>
          Create reusable message templates for common replies. Type <code>/</code> in the
          message composer to search and insert a canned response. Available on Growth
          and Business plans.
        </p>
        <p>
          Example canned responses:
        </p>
        <ul>
          <li>Greeting: &quot;Hi {'{name}'}, thanks for reaching out! How can I help?&quot;</li>
          <li>Follow-up: &quot;Just checking in &mdash; did the solution work for you?&quot;</li>
          <li>Closing: &quot;Glad we could help! Feel free to reach out anytime.&quot;</li>
        </ul>

        <h2>Auto-Routing</h2>
        <p>
          Set up rules to automatically assign conversations based on channel, keywords,
          or customer attributes. For example, route all billing questions to the finance
          team.
        </p>

        <h2>Auto-Tagging</h2>
        <p>
          Automatically apply tags to conversations based on content. Tags help you
          categorize, filter, and report on conversation trends.
        </p>
      </>
    ),
  },
  {
    id: 'billing',
    label: 'Billing & Plans',
    content: (
      <>
        <h1>Billing &amp; Plans</h1>
        <p>
          ConvoCX offers three plans to match your team&apos;s needs. All paid plans include
          a 14-day free trial.
        </p>

        <h2>Plan Comparison</h2>
        <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
        <table>
          <thead>
            <tr>
              <th>Feature</th>
              <th>Starter</th>
              <th>Growth</th>
              <th>Business</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>Price</td><td>Free</td><td>$29/mo</td><td>$99/mo</td></tr>
            <tr><td>Channels</td><td>1</td><td>5</td><td>Unlimited</td></tr>
            <tr><td>Conversations/day</td><td>50</td><td>500</td><td>Unlimited</td></tr>
            <tr><td>Users</td><td>1</td><td>5</td><td>Unlimited</td></tr>
            <tr><td>Unified Inbox</td><td>&#10003;</td><td>&#10003;</td><td>&#10003;</td></tr>
            <tr><td>Analytics</td><td>&mdash;</td><td>&#10003;</td><td>&#10003;</td></tr>
            <tr><td>Canned Responses</td><td>&mdash;</td><td>&#10003;</td><td>&#10003;</td></tr>
            <tr><td>Custom Branding</td><td>&mdash;</td><td>&mdash;</td><td>&#10003;</td></tr>
            <tr><td>API Access</td><td>&mdash;</td><td>&mdash;</td><td>&#10003;</td></tr>
            <tr><td>Priority Support</td><td>&mdash;</td><td>&mdash;</td><td>&#10003;</td></tr>
          </tbody>
        </table>
        </div>

        <h2>Upgrading Your Plan</h2>
        <p>
          Visit <Link to="/billing">Billing Settings</Link> to upgrade or change your plan.
          When upgrading mid-cycle, we prorate the charge &mdash; you only pay for the
          remaining days at the new rate, minus credit for unused time on your current plan.
        </p>

        <h2>Cancellation</h2>
        <p>
          You can cancel anytime from <Link to="/billing">Billing Settings</Link>. Your
          subscription remains active until the end of the current billing period. We do
          not offer refunds for partial months.
        </p>
      </>
    ),
  },
  {
    id: 'api',
    label: 'API Reference',
    content: (
      <>
        <h1>API Reference</h1>
        <p>
          ConvoCX provides a REST API for programmatic access to your conversations, contacts,
          and analytics. API access is available on the Business plan.
        </p>

        <h2>Authentication</h2>
        <p>
          All API requests require a Bearer token in the Authorization header:
        </p>
        <pre><code>Authorization: Bearer {'<your-api-key>'}</code></pre>
        <p>
          API keys can be generated from <strong>Settings &gt; API Keys</strong> in your
          ConvoCX dashboard.
        </p>

        <h2>Base URL</h2>
        <pre><code>https://api.convocx.com/v1</code></pre>

        <h2>Endpoints</h2>

        <h3>Conversations</h3>
        <pre><code>GET    /v1/conversations          List all conversations
GET    /v1/conversations/{'\u007B'}id{'\u007D'}   Get a conversation
POST   /v1/conversations/{'\u007B'}id{'\u007D'}/messages   Send a message</code></pre>

        <h3>Contacts</h3>
        <pre><code>GET    /v1/contacts               List all contacts
GET    /v1/contacts/{'\u007B'}id{'\u007D'}        Get a contact
POST   /v1/contacts               Create a contact</code></pre>

        <h3>Webhooks</h3>
        <pre><code>GET    /v1/webhooks               List webhooks
POST   /v1/webhooks               Create a webhook
DELETE /v1/webhooks/{'\u007B'}id{'\u007D'}        Delete a webhook</code></pre>

        <h2>Rate Limits</h2>
        <p>
          API requests are limited to 1000 requests per hour per API key. Rate limit
          headers are included in every response.
        </p>

        <h2>Errors</h2>
        <p>
          The API returns standard HTTP status codes. Error responses include a JSON body
          with an <code>error</code> field describing the problem.
        </p>
      </>
    ),
  },
];

export function DocsPage() {
  const [active, setActive] = useState<DocSection>('getting-started');
  const isMobile = useMediaQuery('(max-width: 767px)');
  const current = docs.find((d) => d.id === active)!;

  return (
    <div style={{
      minHeight: '100vh',
      background: 'var(--bg-canvas)',
      color: 'var(--text-primary)',
      fontFamily: 'var(--font-sans)',
    }}>
      <DocsNav isMobile={isMobile} />
      <div style={{
        maxWidth: 'var(--container-xl)',
        margin: '0 auto',
        display: 'flex',
        flexDirection: isMobile ? 'column' : 'row',
        gap: 'var(--space-8)',
        padding: isMobile ? 'var(--space-4)' : 'var(--space-8)',
      }}>
        {isMobile ? (
          <nav style={{
            display: 'flex',
            gap: 'var(--space-1)',
            overflowX: 'auto',
            paddingBottom: 'var(--space-2)',
            flexShrink: 0,
          }}>
            {docs.map((doc) => (
              <button
                key={doc.id}
                onClick={() => setActive(doc.id)}
                style={{
                  whiteSpace: 'nowrap',
                  textAlign: 'left',
                  background: active === doc.id ? 'var(--bg-surface)' : 'transparent',
                  color: active === doc.id ? 'var(--text-primary)' : 'var(--text-secondary)',
                  border: '1px solid var(--border-default)',
                  borderRadius: 'var(--radius-md)',
                  padding: 'var(--space-3) var(--space-4)',
                  cursor: 'pointer',
                  fontSize: 'var(--text-sm)',
                  fontWeight: active === doc.id ? 'var(--font-weight-semibold)' : 'var(--font-weight-regular)',
                  transition: 'all var(--duration-quick) var(--ease-standard)',
                  flexShrink: 0,
                }}
              >
                {doc.label}
              </button>
            ))}
          </nav>
        ) : (
          <aside style={{
            width: 220,
            flexShrink: 0,
          }}>
            <nav style={{
              position: 'sticky',
              top: 80,
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--space-1)',
            }}>
              {docs.map((doc) => (
                <button
                  key={doc.id}
                  onClick={() => setActive(doc.id)}
                  style={{
                    textAlign: 'left',
                    background: active === doc.id ? 'var(--bg-surface)' : 'transparent',
                    color: active === doc.id ? 'var(--text-primary)' : 'var(--text-secondary)',
                    border: 'none',
                    borderRadius: 'var(--radius-md)',
                    padding: 'var(--space-2) var(--space-3)',
                    cursor: 'pointer',
                    fontSize: 'var(--text-sm)',
                    fontWeight: active === doc.id ? 'var(--font-weight-semibold)' : 'var(--font-weight-regular)',
                    transition: 'all var(--duration-quick) var(--ease-standard)',
                  }}
                >
                  {doc.label}
                </button>
              ))}
            </nav>
          </aside>
        )}
        <main style={{
          flex: 1,
          minWidth: 0,
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-default)',
          borderRadius: 'var(--radius-xl)',
          padding: isMobile ? 'var(--space-4)' : 'var(--space-8) var(--space-10)',
        }}>
          <div className="docs-content" style={docsContentStyle}>
            {current.content}
          </div>
        </main>
      </div>
    </div>
  );
}

function DocsNav({ isMobile }: { isMobile: boolean }) {
  return (
    <nav style={{
      position: 'sticky',
      top: 0,
      zIndex: 100,
      height: 64,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: isMobile ? '0 var(--space-4)' : '0 var(--space-8)',
      background: 'color-mix(in srgb, var(--bg-canvas) 85%, transparent)',
      backdropFilter: 'blur(12px)',
      borderBottom: '1px solid var(--border-default)',
    }}>
      <Link to="/" style={{
        fontSize: 'var(--text-lg)',
        fontWeight: 'var(--font-weight-bold)',
        color: 'var(--text-primary)',
        textDecoration: 'none',
      }}>
        <span style={{ fontWeight: 'var(--font-weight-semibold)' }}>Convo</span>
        <span style={{ fontWeight: 'var(--font-weight-extrabold)', color: 'var(--color-primary-500)' }}>CX</span>{' '}
        <span style={{ color: 'var(--text-muted)', fontWeight: 'var(--font-weight-regular)', fontSize: 'var(--text-sm)' }}>Docs</span>
      </Link>
      <div style={{ display: 'flex', gap: 'var(--space-6)' }}>
        <Link to="/" style={{ color: 'var(--text-secondary)', textDecoration: 'none', fontSize: 'var(--text-sm)' }}>Home</Link>
        <Link to="/dashboard" style={{
          background: 'var(--interactive-primary)',
          color: 'var(--text-on-primary)',
          padding: 'var(--space-2) var(--space-4)',
          borderRadius: 'var(--radius-md)',
          fontSize: 'var(--text-sm)',
          fontWeight: 'var(--font-weight-semibold)',
          textDecoration: 'none',
        }}>Open App</Link>
      </div>
    </nav>
  );
}

const docsContentStyle: React.CSSProperties = {
  lineHeight: '1.8',
  fontSize: 'var(--text-base)',
  color: 'var(--text-primary)',
  maxWidth: '720px',
};

const css = `
.docs-content h1 {
  font-size: var(--text-3xl);
  font-weight: var(--font-weight-bold);
  margin: 0 0 var(--space-6);
  letter-spacing: -0.02em;
  color: var(--text-primary);
}
.docs-content h2 {
  font-size: var(--text-xl);
  font-weight: var(--font-weight-semibold);
  margin: var(--space-10) 0 var(--space-3);
  color: var(--text-primary);
  padding-top: var(--space-2);
  border-top: 1px solid var(--border-default);
}
.docs-content h3 {
  font-size: var(--text-lg);
  font-weight: var(--font-weight-semibold);
  margin: var(--space-6) 0 var(--space-2);
  color: var(--text-primary);
}
.docs-content p {
  color: var(--text-secondary);
  margin: 0 0 var(--space-4);
}
.docs-content ul, .docs-content ol {
  color: var(--text-secondary);
  margin: 0 0 var(--space-4);
  padding-left: var(--space-6);
}
.docs-content li {
  margin-bottom: var(--space-2);
}
.docs-content code {
  font-family: var(--font-mono);
  font-size: 0.875em;
  background: var(--bg-surface);
  padding: 2px 6px;
  border-radius: var(--radius-sm);
  color: var(--color-primary-400);
}
.docs-content pre {
  background: var(--bg-surface);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  padding: var(--space-4);
  overflow-x: auto;
  margin: 0 0 var(--space-4);
}
.docs-content pre code {
  background: none;
  padding: 0;
  color: var(--text-primary);
}
.docs-content table {
  width: 100%;
  border-collapse: collapse;
  margin: 0 0 var(--space-4);
  font-size: var(--text-sm);
}
.docs-content th, .docs-content td {
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border-default);
  text-align: left;
}
.docs-content th {
  background: var(--bg-surface);
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
}
.docs-content td {
  color: var(--text-secondary);
}
.docs-content a {
  color: var(--text-link);
  text-decoration: underline;
  text-underline-offset: 0.2em;
}
.docs-content strong {
  color: var(--text-primary);
}
`;

const styleEl = document.createElement('style');
styleEl.textContent = css;
if (typeof document !== 'undefined') {
  document.head.appendChild(styleEl);
}
