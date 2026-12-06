import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useMediaQuery } from '../hooks/useMediaQuery';

const STEPS = [
  { key: 'account', title: 'Account Created', description: 'You\'re signed up and ready to go.' },
  { key: 'channel', title: 'Connect a Channel', description: 'Link your first messaging platform.' },
  { key: 'inbox', title: 'See Your Inbox', description: 'Start managing conversations.' },
];

const channelTokenMap: Record<string, string> = {
  whatsapp:  'var(--color-channel-whatsapp)',
  telegram:  'var(--color-channel-telegram)',
  email:     'var(--color-channel-email)',
  facebook:  'var(--color-channel-messenger)',
  instagram: 'var(--color-channel-instagram)',
  web:       'var(--color-channel-web)',
};

const CHANNEL_OPTIONS = [
  { id: 'whatsapp', name: 'WhatsApp', icon: 'message', enabled: false, soon: true },
  { id: 'telegram', name: 'Telegram', icon: 'send', enabled: false, soon: true },
  { id: 'email', name: 'Email', icon: 'mail', enabled: false, soon: true },
  { id: 'facebook', name: 'Facebook', icon: 'fb', enabled: false, soon: true },
  { id: 'instagram', name: 'Instagram', icon: 'insta', enabled: false, soon: true },
  { id: 'web', name: 'Website Chat', icon: 'globe', enabled: false, soon: true },
];

function ChannelIcon({ id }: { id: string }) {
  const paths: Record<string, JSX.Element> = {
    message: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>,
    send: <><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></>,
    mail: <><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 4-10 8L2 4"/></>,
    fb: <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/>,
    insta: <><rect x="2" y="2" width="20" height="20" rx="5" ry="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1.5"/></>,
    globe: <><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></>,
  };
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {paths[id]}
    </svg>
  );
}

export function OnboardingPage() {
  const { account, token } = useAuth();
  const navigate = useNavigate();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const [step, setStep] = useState(0);

  if (!token || !account) {
    return (
      <div style={{
        maxWidth: '640px',
        margin: '0 auto',
        padding: isMobile ? 'var(--space-4)' : 'var(--space-10) var(--space-0)',
        paddingTop: isMobile ? 'var(--space-4)' : 'var(--space-10)',
        textAlign: 'center',
      }}>
        <p style={{ color: 'var(--text-secondary)' }}>
          Please sign up or log in to continue.
        </p>
      </div>
    );
  }

  const isLastStep = step === 2;

  return (
    <div style={{
      maxWidth: '640px',
      margin: '0 auto',
      padding: isMobile ? 'var(--space-4)' : 'var(--space-8) var(--space-0)',
      paddingTop: isMobile ? 'var(--space-4)' : 'var(--space-8)',
    }}>
      <div style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-default)',
        borderRadius: 'var(--radius-xl)',
        padding: isMobile ? 'var(--space-4)' : 'var(--space-8)',
      }}>
        {/* Step Progress */}
        <div role="list" style={{
          display: 'flex',
          justifyContent: 'center',
          gap: 'var(--space-2)',
          marginBottom: 'var(--space-8)',
        }}>
          {STEPS.map((s, i) => (
            <div
              key={s.key}
              role="listitem"
              aria-current={i === step ? 'step' : undefined}
              aria-label={`Step ${i + 1}: ${s.title}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-2)',
              }}
            >
              <div style={{
                width: '32px',
                height: '32px',
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 'var(--text-sm)',
                fontWeight: 'var(--font-weight-semibold)',
                background: i <= step ? 'var(--interactive-primary)' : 'var(--bg-surface-sunken)',
                color: i <= step ? 'var(--color-neutral-0)' : 'var(--text-muted)',
                border: i <= step ? 'none' : '1px solid var(--border-default)',
                transition: 'all var(--duration-quick) var(--ease-standard)',
              }}>
                {i < step ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12"/>
                  </svg>
                ) : (
                  i + 1
                )}
              </div>
              {i < 2 && (
                <div style={{
                  width: '40px',
                  height: '2px',
                  background: i < step ? 'var(--interactive-primary)' : 'var(--border-default)',
                  borderRadius: '1px',
                  transition: 'all var(--duration-quick) var(--ease-standard)',
                }}/>
              )}
            </div>
          ))}
        </div>

        {/* Step Content */}
        <div style={{ textAlign: 'center' }}>
          <h2 style={{
            fontSize: 'var(--text-xl)',
            fontWeight: 'var(--font-weight-bold)',
            margin: '0 0 var(--space-2)',
            color: 'var(--text-primary)',
          }}>
            {STEPS[step].title}
          </h2>
          <p style={{
            color: 'var(--text-secondary)',
            fontSize: 'var(--text-sm)',
            margin: '0 0 var(--space-8)',
          }}>
            {STEPS[step].description}
          </p>

          {/* Step 1: Account Created */}
          {step === 0 && (
            <div style={{
              background: 'var(--bg-surface)',
              borderRadius: 'var(--radius-lg)',
              padding: 'var(--space-6)',
              textAlign: 'left',
              marginBottom: 'var(--space-6)',
            }}>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-3)',
                marginBottom: 'var(--space-4)',
              }}>
                <div style={{
                  width: '40px',
                  height: '40px',
                  borderRadius: 'var(--radius-pill)',
                  background: 'var(--interactive-primary)',
                  color: 'var(--color-neutral-0)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 'var(--text-lg)',
                  fontWeight: 'var(--font-weight-bold)',
                }}>
                  {account.accountName.charAt(0).toUpperCase()}
                </div>
                <div>
                  <div style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>
                    {account.accountName}
                  </div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                    Starter Plan &middot; Free
                  </div>
                </div>
              </div>
              <div style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 'var(--space-3)',
                fontSize: 'var(--text-xs)',
                color: 'var(--text-secondary)',
              }}>
                <div>Channels: {account.limits.channels}</div>
                <div>Team: {account.limits.users} user{account.limits.users !== 1 ? 's' : ''}</div>
              </div>
            </div>
          )}

          {/* Step 2: Connect a Channel */}
          {step === 1 && (
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
              gap: 'var(--space-4)',
              marginBottom: 'var(--space-6)',
            }}>
              {CHANNEL_OPTIONS.map((ch) => {
                const token = channelTokenMap[ch.id] || channelTokenMap.web;
                return (
                <div
                  key={ch.id}
                  style={{
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border-default)',
                    borderRadius: 'var(--radius-lg)',
                    padding: 'var(--space-4)',
                    textAlign: 'center',
                    opacity: ch.enabled ? 1 : 0.6,
                    cursor: ch.enabled ? 'pointer' : 'default',
                  }}
                >
                  <div style={{
                    width: '40px',
                    height: '40px',
                    borderRadius: 'var(--radius-md)',
                    color: token,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    margin: '0 auto var(--space-3)',
                    position: 'relative', isolation: 'isolate',
                  }}>
                    <div style={{ position: 'absolute', inset: 0, borderRadius: 'var(--radius-md)', background: token, opacity: 0.08 }} />
                    <ChannelIcon id={ch.icon} />
                  </div>
                  <div style={{
                    fontSize: 'var(--text-xs)',
                    fontWeight: 'var(--font-weight-medium)',
                    color: 'var(--text-primary)',
                    marginBottom: 'var(--space-1)',
                  }}>
                    {ch.name}
                  </div>
                  <span style={{
                    fontSize: '10px',
                    padding: '2px 6px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-surface)',
                    color: 'var(--text-muted)',
                  }}>
                    Coming soon
                  </span>
                </div>
              );
            })}
            </div>
          )}

          {/* Step 3: See Your Inbox */}
          {step === 2 && (
            <div style={{
              textAlign: 'center',
              marginBottom: 'var(--space-6)',
            }}>
              <div style={{
                width: '64px',
                height: '64px',
                borderRadius: 'var(--radius-pill)',
                background: 'var(--interactive-primary-subtle)',
                color: 'var(--text-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto var(--space-4)',
              }}>
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
                  <polyline points="22 4 12 14.01 9 11.01"/>
                </svg>
              </div>
              <p style={{
                color: 'var(--text-secondary)',
                fontSize: 'var(--text-sm)',
                margin: '0 0 var(--space-2)',
              }}>
                You're all set! Your unified inbox is ready.
              </p>
              <p style={{
                color: 'var(--text-muted)',
                fontSize: 'var(--text-xs)',
              }}>
                Channel connectors will be available soon. For now, explore your dashboard.
              </p>
            </div>
          )}
        </div>

        {/* Actions */}
        <div style={{
          display: 'flex',
          justifyContent: 'center',
          gap: 'var(--space-3)',
        }}>
          {step > 0 && (
            <button
              onClick={() => setStep(step - 1)}
              style={{
                padding: 'var(--space-2) var(--space-6)',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-default)',
                background: 'var(--bg-surface)',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                fontSize: 'var(--text-sm)',
                fontWeight: 'var(--font-weight-medium)',
              }}
            >
              Back
            </button>
          )}
          <button
            onClick={() => {
              if (isLastStep) {
                navigate('/dashboard');
              } else {
                setStep(step + 1);
              }
            }}
            style={{
              padding: 'var(--space-2) var(--space-6)',
              borderRadius: 'var(--radius-md)',
              border: 'none',
              background: 'var(--interactive-primary)',
              color: 'var(--text-on-primary)',
              cursor: 'pointer',
              fontSize: 'var(--text-sm)',
              fontWeight: 'var(--font-weight-semibold)',
            }}
          >
            {isLastStep ? 'Go to Inbox' : 'Continue'}
          </button>
        </div>

        {!isLastStep && (
          <p style={{
            fontSize: 'var(--text-xs)',
            color: 'var(--text-muted)',
            textAlign: 'center',
            marginTop: 'var(--space-4)',
            marginBottom: 0,
          }}>
            <button
              onClick={() => navigate('/dashboard')}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--text-muted)',
                textDecoration: 'underline',
                cursor: 'pointer',
                fontSize: 'var(--text-xs)',
                padding: 0,
              }}
            >
              Skip onboarding
            </button>
          </p>
        )}
      </div>
    </div>
  );
}
