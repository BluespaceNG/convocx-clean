import { z } from 'zod';

export const inviteSchema = z.object({
  email: z.string().email('Invalid email address').max(255),
  role: z.enum(['admin', 'agent']).optional(),
  departmentId: z.string().uuid('Invalid department').optional(),
});

export const createMemberSchema = z.object({
  email: z.string().email('Invalid email address').max(255),
  displayName: z.string().min(1).max(100),
  role: z.enum(['admin', 'agent']).optional(),
  departmentId: z.string().uuid('Invalid department').optional(),
});

export const departmentSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().max(500).optional(),
});

export const departmentPatchSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().max(500).nullable().optional(),
});

export const departmentMemberSchema = z.object({
  userId: z.string().uuid('Invalid user'),
});

export const joinSchema = z.object({
  token: z.string().min(1, 'Token is required').uuid('Invalid invite token'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  displayName: z.string().max(100).optional(),
});
