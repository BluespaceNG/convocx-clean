import { z } from 'zod';

export const createLabelSchema = z.object({
  name: z.string().min(1, 'Label name is required').max(100),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color must be a hex value like #6366f1').optional(),
});

export const updateLabelSchema = z.object({
  name: z.string().min(1, 'Label name cannot be empty').max(100).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color must be a hex value like #6366f1').optional(),
});

export const assignLabelSchema = z.object({
  labelId: z.string().uuid('labelId must be a UUID'),
});