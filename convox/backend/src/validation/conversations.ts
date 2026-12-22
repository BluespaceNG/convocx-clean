import { z } from 'zod';

// ~4 MB decoded binary per attachment (base64 inflates by ~4/3)
const MAX_ATTACHMENT_BASE64_LENGTH = 5_600_000;
const MAX_ATTACHMENTS = 3;

const attachmentSchema = z.object({
  filename: z.string().min(1).max(255),
  contentType: z.string().min(1).max(100),
  dataBase64: z.string().min(1).max(MAX_ATTACHMENT_BASE64_LENGTH),
});

export const sendMessageSchema = z.object({
  body: z.string().max(10000).optional(),
  content: z.string().max(10000).optional(),
  attachments: z.array(attachmentSchema).max(MAX_ATTACHMENTS).optional(),
  isPrivate: z.boolean().optional(),
  subject: z.string().max(500).optional(),
  cc: z.string().max(2000).optional(),
  bcc: z.string().max(2000).optional(),
  replyToMessageId: z.string().min(1).max(100).optional(),
}).refine(
  (data) =>
    (data.body !== undefined && data.body.trim().length > 0) ||
    (data.content !== undefined && data.content.trim().length > 0) ||
    (data.attachments !== undefined && data.attachments.length > 0),
  { message: 'Message body or at least one attachment is required', path: ['body'] },
);

export const updateConversationSchema = z.object({
  status: z.enum(['open', 'resolved', 'pending']).optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  assigned_to: z.string().uuid().nullable().optional(),
  is_archived: z.boolean().optional(),
  is_starred: z.boolean().optional(),
  is_pinned: z.boolean().optional(),
  team_id: z.string().uuid().nullable().optional(),
});
