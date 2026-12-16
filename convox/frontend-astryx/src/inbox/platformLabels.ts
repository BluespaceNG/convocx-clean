/**
 * Human-friendly channel/platform labels for conversation + contact surfaces.
 * Replaces raw account names (some workspaces name a channel "Meta" or
 * "AllPost") with a consistent platform label beside status/preview.
 */
const PLATFORM_LABELS: Record<string, string> = {
  whatsapp: 'WhatsApp',
  whatsapp_business: 'WhatsApp',
  facebook: 'Messenger',
  facebook_page: 'Facebook Page',
  facebook_group: 'Facebook Group',
  messenger: 'Messenger',
  instagram: 'Instagram',
  email: 'Email',
  gmail: 'Gmail',
  sms: 'SMS',
  web: 'Web chat',
  website: 'Web chat',
  telegram: 'Telegram',
  twitter: 'X (Twitter)',
  x: 'X (Twitter)',
  tiktok: 'TikTok',
  linkedin: 'LinkedIn',
  linkedin_page: 'LinkedIn Page',
  line: 'LINE',
  api: 'API',
  voice: 'Voice',
  meta: 'Meta',
  custom: 'Webhook',
};

export function platformLabel(platform: string | null | undefined): string {
  if (!platform) return 'Conversation';
  return PLATFORM_LABELS[platform] ?? platform.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
