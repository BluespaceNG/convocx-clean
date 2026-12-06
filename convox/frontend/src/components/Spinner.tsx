import React from 'react';

interface Props {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const sizeMap = { sm: 16, md: 24, lg: 36 };

export function Spinner({ size = 'md', className }: Props) {
  const px = sizeMap[size];

  return (
    <span
      role="status"
      aria-label="Loading"
      className={className}
      style={{
        display: 'inline-block',
        width: px,
        height: px,
        border: '2px solid var(--border-default)',
        borderTopColor: 'var(--interactive-primary)',
        borderRadius: 'var(--radius-pill)',
        animation: 'convox-spin 0.6s linear infinite',
      }}
    />
  );
}
