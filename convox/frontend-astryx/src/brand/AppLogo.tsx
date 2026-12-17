/**
 * Official provider / app logos for Services and Apps pages.
 *
 * Icons are bundled in /public/logos (simple-icons brand marks for the
 * monochrome glyphs on each provider's brand tile; official favicon marks
 * for Paystack, Flutterwave, Monnify and Bachs) so the UI never depends on
 * a third-party CDN at runtime. If an id has no bundled mark we fall back
 * to its initial so new providers never render a broken image.
 */
import type { CSSProperties } from 'react';

interface LogoDef {
  file: string;
  bg: string;
  fg?: string;
  /** Raster marks (PNG/ICO) render on a neutral tile at a larger ratio. */
  raster?: boolean;
}

const LOGOS: Record<string, LogoDef> = {
  whatsapp: { file: '/logos/whatsapp.svg', bg: '#25D366' },
  facebook: { file: '/logos/facebook.svg', bg: '#1877F2' },
  facebook_group: { file: '/logos/facebook.svg', bg: '#1877F2' },
  instagram: { file: '/logos/instagram.svg', bg: '#E4405F' },
  instagram_standalone: { file: '/logos/instagram.svg', bg: '#E4405F' },
  threads: { file: '/logos/threads.svg', bg: '#111111' },
  mastodon: { file: '/logos/mastodon.svg', bg: '#6364FF' },
  bluesky: { file: '/logos/bluesky.svg', bg: '#0285FF' },
  telegram: { file: '/logos/telegram.svg', bg: '#26A5E4' },
  sms: { file: '/logos/sms.svg', bg: '#F22F46' },
  voice: { file: '/logos/voice.svg', bg: '#F97316' },
  website: { file: '/logos/website.svg', bg: '#0EA5E9' },
  twitter: { file: '/logos/twitter.svg', bg: '#111111' },
  x: { file: '/logos/x.svg', bg: '#111111' },
  tiktok: { file: '/logos/tiktok.svg', bg: '#111111' },
  linkedin: { file: '/logos/linkedin.svg', bg: '#0A66C2' },
  linkedin_page: { file: '/logos/linkedin.svg', bg: '#0A66C2' },
  youtube: { file: '/logos/youtube.svg', bg: '#FF0000' },
  pinterest: { file: '/logos/pinterest.svg', bg: '#BD081C' },
  line: { file: '/logos/line.svg', bg: '#06C755' },
  api: { file: '/logos/api.svg', bg: '#6366F1' },
  email: { file: '/logos/email.svg', bg: '#EA4335' },
  gmail: { file: '/logos/email.svg', bg: '#EA4335' },
  outlook: { file: '/logos/outlook.svg', bg: '#FFFFFF' },
  shopify: { file: '/logos/shopify.svg', bg: '#5E8E3E' },
  woocommerce: { file: '/logos/woocommerce.svg', bg: '#7F54B3' },
  paystack: { file: '/logos/paystack.png', bg: '#FFFFFF', raster: true },
  flutterwave: { file: '/logos/flutterwave.png', bg: '#FFFFFF', raster: true },
  monnify: { file: '/logos/monnify.png', bg: '#FFFFFF', raster: true },
  bachs: { file: '/logos/bachs.png', bg: '#FFFFFF', raster: true },
  paddle: { file: '/logos/paddle.svg', bg: '#242424' },
  stripe: { file: '/logos/stripe.svg', bg: '#635BFF' },
  slack: { file: '/logos/slack.svg', bg: '#4A154B' },
  wordpress: { file: '/logos/wordpress.svg', bg: '#21759B' },
  zoho: { file: '/logos/zoho.svg', bg: '#C8202F' },
  'zoho-crm': { file: '/logos/zoho.svg', bg: '#C8202F' },
  'google-translate': { file: '/logos/googletranslate.svg', bg: '#4285F4' },
  googleTranslate: { file: '/logos/googletranslate.svg', bg: '#4285F4' },
  openai: { file: '/logos/openai.svg', bg: '#10A37F' },
  realtimekit: { file: '/logos/realtimekit.svg', bg: '#F38020' },
  dialogflow: { file: '/logos/dialogflow.svg', bg: '#F9AB00' },
  custom: { file: '/logos/custom.svg', bg: '#0F766E' },
  'facebook-leads': { file: '/logos/facebook.svg', bg: '#1877F2' },
  'instagram-leads': { file: '/logos/instagram.svg', bg: '#E4405F' },
  'linkedin-leads': { file: '/logos/linkedin.svg', bg: '#0A66C2' },
  'google-ads': { file: '/logos/googleads.svg', bg: '#FFFFFF' },
  'tiktok-leads': { file: '/logos/tiktok.svg', bg: '#111111' },
  'webhook-leads': { file: '/logos/custom.svg', bg: '#0F766E' },
};

const ALIASES: Record<string, string> = {
  'google translate': 'google-translate',
  'microsoft 365': 'outlook',
  googletranslate: 'google-translate',
  'cloudflare realtimekit': 'realtimekit',
  'custom webhook': 'custom',
  'zoho crm': 'zoho-crm',
  'whatsapp business': 'whatsapp',
  'x / twitter': 'twitter',
};

function lookup(id: string): LogoDef | undefined {
  const clean = String(id ?? '').trim().toLowerCase();
  return LOGOS[clean] ?? LOGOS[ALIASES[clean] ?? ''];
}

export interface AppLogoProps {
  id: string;
  /** Square pixel size of the logo tile. */
  size?: number;
  className?: string;
  /** Alt text / accessible label. */
  label?: string;
}

export function AppLogo({ id, size = 28, className = '', label }: AppLogoProps) {
  const def = lookup(id);
  if (!def) {
    return (
      <span
        className={`ccx-applogo ccx-applogo--fallback ${className}`}
        style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.42)) } as CSSProperties}
        aria-label={label ?? id}
        data-testid={`app-logo-${id}`}
      >
        {String(label ?? id).trim().charAt(0).toUpperCase() || '?'}
      </span>
    );
  }
  const style: CSSProperties = {
    width: size,
    height: size,
    background: def.bg,
    color: def.fg ?? '#ffffff',
  };
  return (
    <span
      className={`ccx-applogo${def.raster ? ' ccx-applogo--raster' : ''} ${className}`}
      style={style}
      data-testid={`app-logo-${id}`}
      data-provider={id}
    >
      <img src={def.file} alt={`${label ?? id} logo`} loading="lazy" draggable={false} />
    </span>
  );
}

export function hasAppLogo(id: string): boolean {
  return Boolean(lookup(id));
}
