import React from 'react';
import { Link } from 'react-router-dom';
import { useMediaQuery } from '../hooks/useMediaQuery';

export function PrivacyPage() {
  const isMobile = useMediaQuery('(max-width: 767px)');
  return (
    <div style={{
      minHeight: '100vh',
      background: 'var(--bg-canvas)',
      color: 'var(--text-primary)',
      fontFamily: 'var(--font-sans)',
    }}>
      <LegalNav isMobile={isMobile} />
      <main style={{
        maxWidth: '720px',
        margin: '0 auto',
        padding: isMobile ? 'var(--space-6) var(--space-4) var(--space-16)' : 'var(--space-12) var(--space-8) var(--space-20)',
      }}>
        <div className="legal-content">
          <h1>Privacy Policy</h1>
          <p className="effective">Effective Date: January 1, 2026</p>

          <h2>1. Introduction</h2>
          <p>
            ConvoCX (&ldquo;we,&rdquo; &ldquo;our,&rdquo; or &ldquo;us&rdquo;) is committed to
            protecting your privacy. This Privacy Policy explains how we collect, use, disclose,
            and safeguard your information when you use our unified messaging inbox service.
          </p>

          <h2>2. Information We Collect</h2>

          <h3>2.1 Information You Provide</h3>
          <ul>
            <li><strong>Account Information:</strong> Name, email address, company name, and billing details when you create an account.</li>
            <li><strong>Payment Information:</strong> Credit card and billing details processed securely through our payment processor (Paystack). We do not store full payment card details.</li>
            <li><strong>Message Content:</strong> Messages you send and receive through connected channels, including text, media, and attachments.</li>
          </ul>

          <h3>2.2 Information Collected Automatically</h3>
          <ul>
            <li><strong>Usage Data:</strong> Pages visited, features used, actions taken within the Service.</li>
            <li><strong>Device Information:</strong> Browser type, operating system, IP address, and device identifiers.</li>
            <li><strong>Log Data:</strong> Server logs including timestamps, error reports, and performance metrics.</li>
          </ul>

          <h3>2.3 Information from Third Parties</h3>
          <p>
            When you connect third-party channels (WhatsApp, Telegram, Twitter, etc.), we receive
            messages and metadata from those platforms as authorized by your connection.
          </p>

          <h2>3. How We Use Your Information</h2>
          <p>We use the information we collect to:</p>
          <ul>
            <li>Provide, maintain, and improve the Service</li>
            <li>Process transactions and manage subscriptions</li>
            <li>Send administrative notifications, updates, and security alerts</li>
            <li>Respond to support requests and provide customer service</li>
            <li>Monitor and analyze usage patterns and trends</li>
            <li>Detect, prevent, and address technical issues and abuse</li>
            <li>Comply with legal obligations</li>
          </ul>

          <h2>4. Data Sharing and Disclosure</h2>
          <p>We do not sell your personal information. We may share information:</p>
          <ul>
            <li><strong>With Service Providers:</strong> Third-party vendors who help us operate the Service (payment processors, hosting providers, analytics).</li>
            <li><strong>As Required by Law:</strong> To comply with legal obligations, enforce our Terms, or protect our rights and safety.</li>
            <li><strong>With Your Consent:</strong> When you direct us to share information with third-party platforms.</li>
            <li><strong>Business Transfers:</strong> In connection with a merger, acquisition, or sale of assets.</li>
          </ul>

          <h2>5. Data Retention</h2>
          <p>
            We retain your account information for as long as your account is active. Message data
            is retained for the duration of your subscription plus 30 days after cancellation,
            after which it is permanently deleted from our active systems. Backups may retain data
            for up to 90 additional days.
          </p>
          <p>
            You may request earlier deletion of your data by contacting us at{' '}
            <a href="mailto:privacy@convocx.com">privacy@convocx.com</a>.
          </p>

          <h2>6. Data Security</h2>
          <p>
            We implement industry-standard security measures including encryption in transit (TLS)
            and at rest (AES-256), access controls, and regular security audits. However, no method
            of electronic storage or transmission is 100% secure, and we cannot guarantee absolute
            security.
          </p>

          <h2>7. Your Rights</h2>
          <p>Depending on your jurisdiction, you may have the right to:</p>
          <ul>
            <li>Access the personal data we hold about you</li>
            <li>Correct inaccurate or incomplete data</li>
            <li>Request deletion of your data</li>
            <li>Object to or restrict processing of your data</li>
            <li>Receive your data in a portable format</li>
            <li>Withdraw consent where processing is based on consent</li>
          </ul>
          <p>
            To exercise these rights, contact us at{' '}
            <a href="mailto:privacy@convocx.com">privacy@convocx.com</a>. We will respond within
            30 days.
          </p>

          <h2>8. Cookies and Tracking</h2>
          <p>
            ConvoCX uses essential cookies for authentication and session management. We do not
            use tracking cookies or third-party analytics cookies on the application. Our payment
            processor may use cookies as necessary for payment processing.
          </p>

          <h2>9. International Data Transfers</h2>
          <p>
            Your information may be transferred to and processed in countries other than your
            country of residence. We ensure appropriate safeguards are in place for such transfers
            in accordance with applicable law.
          </p>

          <h2>10. Children&apos;s Privacy</h2>
          <p>
            The Service is not intended for individuals under the age of 16. We do not knowingly
            collect personal information from children. If we learn that we have collected
            information from a child under 16, we will delete it promptly.
          </p>

          <h2>11. Changes to This Policy</h2>
          <p>
            We may update this Privacy Policy from time to time. We will notify you of material
            changes via email or through the Service. The updated policy will be effective upon
            posting.
          </p>

          <h2>12. Contact Us</h2>
          <p>
            If you have questions about this Privacy Policy or our data practices, contact us at:
          </p>
          <p>
            Email: <a href="mailto:privacy@convocx.com">privacy@convocx.com</a>
          </p>
        </div>
      </main>
    </div>
  );
}

function LegalNav({ isMobile }: { isMobile: boolean }) {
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
        fontSize: isMobile ? 'var(--text-base)' : 'var(--text-lg)',
        fontWeight: 'var(--font-weight-bold)',
        color: 'var(--text-primary)',
        textDecoration: 'none',
      }}>
        <span style={{ fontWeight: 'var(--font-weight-semibold)' }}>Convo</span>
        <span style={{ fontWeight: 'var(--font-weight-extrabold)', color: 'var(--color-primary-500)' }}>CX</span>
      </Link>
      <div style={{ display: 'flex', gap: isMobile ? 'var(--space-4)' : 'var(--space-6)' }}>
        <Link to="/terms" style={{ color: 'var(--text-secondary)', textDecoration: 'none', fontSize: 'var(--text-sm)' }}>Terms</Link>
        <Link to="/privacy" style={{ color: 'var(--interactive-primary)', textDecoration: 'none', fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-semibold)' }}>Privacy</Link>
      </div>
    </nav>
  );
}

const legalCss = `
.legal-content h1 {
  font-size: var(--text-3xl);
  font-weight: var(--font-weight-bold);
  margin: 0 0 var(--space-2);
  letter-spacing: -0.02em;
}
.legal-content .effective {
  color: var(--text-muted);
  font-size: var(--text-sm);
  margin: 0 0 var(--space-8);
}
.legal-content h2 {
  font-size: var(--text-lg);
  font-weight: var(--font-weight-semibold);
  margin: var(--space-8) 0 var(--space-3);
  color: var(--text-primary);
}
.legal-content h3 {
  font-size: var(--text-base);
  font-weight: var(--font-weight-semibold);
  margin: var(--space-6) 0 var(--space-2);
  color: var(--text-primary);
}
.legal-content p {
  color: var(--text-secondary);
  line-height: 1.8;
  margin: 0 0 var(--space-4);
}
.legal-content ul {
  color: var(--text-secondary);
  margin: 0 0 var(--space-4);
  padding-left: var(--space-6);
  line-height: 1.8;
}
.legal-content li {
  margin-bottom: var(--space-2);
}
.legal-content a {
  color: var(--text-link);
  text-decoration: underline;
  text-underline-offset: 0.2em;
}
.legal-content strong {
  color: var(--text-primary);
}
`;

const styleEl = document.createElement('style');
styleEl.textContent = legalCss;
if (typeof document !== 'undefined') {
  document.head.appendChild(styleEl);
}
