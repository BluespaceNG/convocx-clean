import { useState } from 'react';

/**
 * AvatarCircle — initials/photo avatar that always renders.
 * (Astryx Avatar showed blank in this app when src was empty/undefined —
 * initials fallback didn't trigger reliably across browsers.)
 */
export function AvatarCircle({
  name,
  src,
  size = 36,
  tone = 'customer',
}: {
  name: string;
  src?: string | null;
  size?: number;
  tone?: 'agent' | 'customer';
}) {
  const label = (name || '').trim();
  const [imgFailed, setImgFailed] = useState(false);
  if (src && !imgFailed) {
    return (
      <img
        className="ccx-avatar-circle ccx-avatar-circle--img"
        src={src}
        alt={label || 'Avatar'}
        width={size}
        height={size}
        style={{ width: size, height: size }}
        onError={() => setImgFailed(true)}
      />
    );
  }
  const words = label.split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
  const initials = words.length
    ? (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : (words[0][1] ?? ''))).toUpperCase()
    : '?';
  return (
    <span
      className={`ccx-avatar-circle ccx-avatar-circle--${tone}`}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.36)) }}
      aria-hidden="true"
      title={label || undefined}
    >
      {initials}
    </span>
  );
}
