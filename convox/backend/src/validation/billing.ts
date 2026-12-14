import { z } from 'zod';

export const checkoutSchema = z.object({
  // Legacy fields accepted but ignored — account identity now comes from
  // the authenticated session (the old contract let anyone init checkout
  // for any accountId).
  accountId: z.string().min(1).optional(),
  accountName: z.string().min(1).max(200).optional(),
  userEmail: z.string().email().max(255).optional(),
  plan: z.enum(['starter', 'growth', 'business', 'unlimited'], {
    message: 'Invalid plan. Must be one of: starter, growth, business, unlimited',
  }),
  interval: z.enum(['month', 'year']).optional(),
  // BillingPage sends cycle: 'monthly' | 'annual'.
  cycle: z.enum(['monthly', 'annual']).optional(),
});

export const cancelSchema = z.object({
  accountId: z.string().min(1).optional(),
  subscriptionCode: z.string().min(1).optional(),
  emailToken: z.string().min(1).optional(),
});
