import { z } from 'zod';

export const inviteSchema = z.object({
  email: z.string().email('Invalid email address').max(255),
  role: z.enum(['admin', 'agent']).optional(),
});

export const joinSchema = z.object({
  token: z.string().min(1, 'Token is required').uuid('Invalid invite token'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  displayName: z.string().max(100).optional(),
});
