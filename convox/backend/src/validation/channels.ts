import { z } from 'zod';

// Mixpost-first: separate providers stay separate (matches Mixpost
// SocialProviders identifiers). Generic/manual-only providers ride the
// website platform until their adapter lands.
export const SUPPORTED_PLATFORMS = [
  'email', 'telegram', 'facebook', 'facebook_group', 'instagram',
  'twitter', 'whatsapp', 'tiktok', 'sms', 'voice', 'website', 'linkedin',
  'linkedin_page', 'threads', 'mastodon', 'bluesky', 'youtube', 'pinterest',
] as const;

// Required credential fields per platform. Only Meta channels (the F-02
// scope of CON-732) are enforced here; other platforms validate credentials
// presence only, leaving field-level checks to the native channel adapters.
const REQUIRED_CREDENTIAL_FIELDS: Record<string, string[]> = {
  whatsapp: ['phoneNumber', 'phoneNumberId', 'businessAccountId', 'accessToken'],
  facebook: ['pageAccessToken', 'pageId'],
  instagram: ['pageAccessToken', 'pageId', 'instagramPageId'],
};

const widgetConfigSchema = z.object({
  greeting: z.string().max(400).optional(),
  primaryColor: z.string().max(32).optional(),
  widgetTitle: z.string().max(120).optional(),
  widgetPosition: z.enum(['left', 'right']).optional(),
  widgetLogoVariant: z.enum(['default', 'inverted']).optional(),
  launcherIcon: z.enum(['chat', 'message', 'help', 'sparkles']).optional(),
  ai: z.object({
    enabled: z.boolean().optional(),
    knowledgeBase: z.boolean().optional(),
    customerRecords: z.boolean().optional(),
  }).optional(),
  preChat: z.object({
    enabled: z.boolean().optional(),
    fields: z.array(z.object({
      key: z.enum(['name', 'email', 'phone']),
      label: z.string().max(80).optional(),
      required: z.boolean().optional(),
    })).optional(),
    customFields: z.array(z.object({
      key: z.string().min(1).max(40),
      label: z.string().max(80),
      type: z.enum(['text', 'email', 'phone', 'number']).optional(),
      required: z.boolean().optional(),
    })).max(10).optional(),
  }).optional(),
});

export const createChannelSchema = z
  .object({
    name: z.string().min(1, 'Name is required').max(200),
    platform: z.enum(SUPPORTED_PLATFORMS, {
      message: `Unsupported platform. Must be one of: ${SUPPORTED_PLATFORMS.join(', ')}`,
    }),
    credentials: z.record(z.string(), z.unknown()).optional(),
    widgetConfig: widgetConfigSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.platform === 'website') return;

    if (data.credentials === undefined || data.credentials === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Credentials are required for this platform',
        path: ['credentials'],
      });
      return;
    }

    const required = REQUIRED_CREDENTIAL_FIELDS[data.platform];
    if (!required) return;

    for (const key of required) {
      const value = data.credentials[key];
      if (typeof value !== 'string' || value.trim() === '') {
        ctx.addIssue({
          code: 'custom',
          message: `${key} is required for ${data.platform}`,
          path: ['credentials', key],
        });
      }
    }
  });

export const updateChannelSchema = z.object({
  name: z.string().min(1, 'Name cannot be empty').max(200).optional(),
  credentials: z.record(z.string(), z.unknown()).optional(),
  widgetConfig: widgetConfigSchema.optional(),
  autoReply: z.object({
    mode: z.enum(['default', 'custom', 'disabled']).optional(),
    enabled: z.boolean().optional(),
    message: z.string().max(2000).optional(),
  }).optional(),
});

// OAuth-driven platforms connect via an authorize URL instead of pasted
// credentials. TikTok connect is handled natively; Messenger (facebook) and
// Instagram use the ConvoCX-owned Meta app OAuth flow (PRD D4, FR-3.2.2 /
// FR-3.2.4) when FACEBOOK_APP_ID is configured, else fall back to manual
// page-token entry. WhatsApp uses the Embedded Signup SDK flow
// (routes/whatsappOAuth.ts) but is kept off OAUTH_PLATFORMS because its connect
// is a client-side SDK handoff rather than a redirect-URI OAuth dialog.
// Email uses the ConvoCX-owned Gmail OAuth flow (PRD D4, FR-3.2.5).
export const OAUTH_PLATFORMS = ['tiktok', 'facebook', 'instagram', 'email', 'twitter'] as const;

export const oauthAuthorizeSchema = z.object({
  platform: z.enum(OAUTH_PLATFORMS, {
    message: `OAuth authorize is supported only for: ${OAUTH_PLATFORMS.join(', ')}`,
  }),
});
