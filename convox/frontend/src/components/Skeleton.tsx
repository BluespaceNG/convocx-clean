import React from 'react';

interface Props {
  variant?: 'text' | 'card' | 'avatar' | 'message-row';
  width?: string | number;
  height?: string | number;
  count?: number;
}

const baseStyle: React.CSSProperties = {
  background: 'var(--bg-surface)',
  borderRadius: 'var(--radius-md)',
  animation: 'convox-shimmer 1.5s ease-in-out infinite',
};

function SkeletonBlock({ style }: { style: React.CSSProperties }) {
  return <div style={{ ...baseStyle, ...style }} />;
}

export function Skeleton({ variant = 'text', width, height, count = 1 }: Props) {
  const items = Array.from({ length: count }, (_, i) => i);

  if (variant === 'message-row') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
        {items.map((i) => (
          <div key={i} style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'flex-start' }}>
            <SkeletonBlock style={{ width: 32, height: 32, borderRadius: 'var(--radius-pill)', flexShrink: 0 }} />
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              <SkeletonBlock style={{ width: '30%', height: 10 }} />
              <SkeletonBlock style={{ width: '70%', height: 36, borderRadius: 'var(--radius-lg)' }} />
              <SkeletonBlock style={{ width: '20%', height: 8, marginTop: 'var(--space-1)' }} />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'card') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
        {items.map((i) => (
          <div key={i} style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 'var(--space-3)',
            padding: 'var(--space-3) var(--space-4)',
            borderBottom: '1px solid var(--border-default)',
          }}>
            <SkeletonBlock style={{ width: 'var(--avatar-md)', height: 'var(--avatar-md)', borderRadius: 'var(--radius-pill)', flexShrink: 0 }} />
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <SkeletonBlock style={{ width: '40%', height: 12 }} />
                <SkeletonBlock style={{ width: '15%', height: 10 }} />
              </div>
              <SkeletonBlock style={{ width: '80%', height: 10 }} />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'avatar') {
    const px = width ?? height ?? 40;
    return (
      <>
        {items.map((i) => (
          <SkeletonBlock key={i} style={{ width: px, height: px, borderRadius: 'var(--radius-pill)' }} />
        ))}
      </>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
      {items.map((i) => (
        <SkeletonBlock key={i} style={{ width: width ?? '100%', height: height ?? 14 }} />
      ))}
    </div>
  );
}
