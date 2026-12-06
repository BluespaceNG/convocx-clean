import React from 'react';
import { Link } from 'react-router-dom';
import { useMediaQuery } from '../hooks/useMediaQuery';

export function TermsPage() {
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
          <h1>Terms of Service</h1>
          <p className="effective">Effective Date: January 1, 2026</p>

          <h2>1. Acceptance of Terms</h2>
          <p>
            By accessing or using ConvoCX (&ldquo;the Service&rdquo;), you agree to be bound by
            these Terms of Service (&ldquo;Terms&rdquo;). If you do not agree to these Terms, do not
            use the Service.
          </p>

          <h2>2. Description of Service</h2>
          <p>
            ConvoCX provides a unified messaging inbox that aggregates conversations from
            multiple communication channels, including but not limited to WhatsApp, Telegram,
            email, Twitter, Facebook, and Instagram.
          </p>

          <h2>3. Account Registration</h2>
          <p>
            You must provide accurate and complete information when creating an account. You are
            responsible for maintaining the confidentiality of your account credentials and for
            all activities that occur under your account.
          </p>

          <h2>4. Subscription Plans and Billing</h2>
          <p>
            ConvoCX offers multiple subscription tiers. By selecting a paid plan, you agree to
            pay the fees associated with that plan. Fees are billed in advance on a monthly or
            annual basis, depending on your selection. All fees are non-refundable except as
            required by applicable law.
          </p>
          <p>
            We may change our fees with 30 days&apos; notice. Your continued use of the Service
            after a fee change constitutes acceptance of the new fees.
          </p>

          <h2>5. Free Trial</h2>
          <p>
            Paid plans include a 14-day free trial. At the end of the trial period, you will be
            charged the applicable subscription fee unless you cancel before the trial ends.
          </p>

          <h2>6. Cancellation</h2>
          <p>
            You may cancel your subscription at any time from your Billing Settings. Cancellation
            takes effect at the end of your current billing period. You will retain access to the
            Service until that date. No refunds are provided for partial billing periods.
          </p>

          <h2>7. Acceptable Use</h2>
          <p>You agree not to:</p>
          <ul>
            <li>Use the Service for any unlawful purpose or in violation of any applicable laws</li>
            <li>Send unsolicited messages (spam) through the Service</li>
            <li>Attempt to gain unauthorized access to any part of the Service</li>
            <li>Interfere with or disrupt the Service or its infrastructure</li>
            <li>Resell or redistribute the Service without authorization</li>
            <li>Use the Service to transmit malware, viruses, or harmful code</li>
          </ul>

          <h2>8. Intellectual Property</h2>
          <p>
            The Service, including its original content, features, and functionality, is owned by
            ConvoCX and is protected by international copyright, trademark, and other intellectual
            property laws.
          </p>
          <p>
            You retain ownership of all content you transmit through the Service. By using the
            Service, you grant us a limited license to process and transmit your content as
            necessary to provide the Service.
          </p>

          <h2>9. Third-Party Services</h2>
          <p>
            The Service integrates with third-party platforms (WhatsApp, Telegram, Twitter, etc.).
            Your use of these platforms is subject to their respective terms of service. ConvoCX
            is not responsible for the practices or content of third-party services.
          </p>

          <h2>10. Limitation of Liability</h2>
          <p>
            TO THE MAXIMUM EXTENT PERMITTED BY LAW, CONVOCX SHALL NOT BE LIABLE FOR ANY INDIRECT,
            INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES, INCLUDING BUT NOT LIMITED TO
            LOSS OF PROFITS, DATA, USE, OR GOODWILL, ARISING OUT OF OR IN CONNECTION WITH YOUR USE
            OF THE SERVICE.
          </p>

          <h2>11. Disclaimer of Warranties</h2>
          <p>
            THE SERVICE IS PROVIDED &ldquo;AS IS&rdquo; AND &ldquo;AS AVAILABLE&rdquo; WITHOUT
            WARRANTIES OF ANY KIND, WHETHER EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
            IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND
            NON-INFRINGEMENT.
          </p>

          <h2>12. Indemnification</h2>
          <p>
            You agree to indemnify and hold harmless ConvoCX and its officers, directors,
            employees, and agents from any claims, damages, losses, or expenses arising out of
            your use of the Service or violation of these Terms.
          </p>

          <h2>13. Termination</h2>
          <p>
            We reserve the right to suspend or terminate your account at any time for violation
            of these Terms, with or without notice. Upon termination, your right to use the
            Service will immediately cease.
          </p>

          <h2>14. Changes to Terms</h2>
          <p>
            We may modify these Terms at any time. We will notify you of material changes via
            email or through the Service. Your continued use after changes become effective
            constitutes acceptance of the modified Terms.
          </p>

          <h2>15. Governing Law</h2>
          <p>
            These Terms shall be governed by and construed in accordance with applicable laws,
            without regard to conflict of law principles. Any disputes shall be resolved through
            binding arbitration.
          </p>

          <h2>16. Contact</h2>
          <p>
            For questions about these Terms, contact us at{' '}
            <a href="mailto:legal@convocx.com">legal@convocx.com</a>.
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
        <Link to="/terms" style={{ color: 'var(--interactive-primary)', textDecoration: 'none', fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-semibold)' }}>Terms</Link>
        <Link to="/privacy" style={{ color: 'var(--text-secondary)', textDecoration: 'none', fontSize: 'var(--text-sm)' }}>Privacy</Link>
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
`;

const styleEl = document.createElement('style');
styleEl.textContent = legalCss;
if (typeof document !== 'undefined') {
  document.head.appendChild(styleEl);
}
