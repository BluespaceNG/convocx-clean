import { z } from 'zod';

export const checkoutSchema = z.object({
  accountId: z.string().min(1, 'Account ID is required'),
  accountName: z.string().min(1, 'Account name is required').max(200),
  userEmail: z.string().email('Invalid email address').max(255),
  plan: z.enum(['starter', 'growth', 'business'], {
    message: 'Invalid plan. Must be one of: starter, growth, business',
  }),
  interval: z.enum(['month', 'year']).optional(),
});

export const cancelSchema = z.object({
  accountId: z.string().min(1).optional(),
  subscriptionCode: z.string().min(1).optional(),
  emailToken: z.string().min(1).optional(),
}).refine(
  (data) => (data.subscriptionCode && data.emailToken) || data.accountId,
  { message: 'Provide subscriptionCode+emailToken or accountId', path: ['accountId'] },
);
