/**
 * Shared safety checks for automatic email replies.
 *
 * Auto-responders must never answer themselves, their own mailbox, another
 * machine-generated message, a mailing list or a bulk notification. Without
 * these checks an auto-reply sent to the connected mailbox itself is ingested
 * again on the next IMAP poll and starts an endless reply loop.
 */
export const EMAIL_ADDRESS_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const AUTOMATED_SENDER_RE = /^(?:no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce[s]?|notifications?|auto(?:reply|responder))(?:[+._-].*)?@/i;
const AUTOMATED_LOCAL_PART_RE = /^(?:no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce[s]?|notifications?|auto(?:reply|responder))(?:[+._-].*)?$/i;
const AUTO_SUBJECT_RE = /^\s*(?:(?:re|fwd?):\s*)*(?:auto(?:matic)?(?:\s+reply)?\s*:|automatic reply\b|out of (?:the )?office\b|auto(?:mated)?\s+response\b)/i;

export interface InboundReplyHeaders {
  autoSubmitted?: string | null;
  precedence?: string | null;
  autoResponseSuppress?: string | null;
  listId?: string | null;
}

export function normalizeReplyEmail(value: string | null | undefined): string {
  return String(value ?? '').trim().toLowerCase();
}

export function isAutomatedSender(email: string | null | undefined): boolean {
  const normalized = normalizeReplyEmail(email);
  const [local] = normalized.split('@');
  return Boolean(local) && AUTOMATED_LOCAL_PART_RE.test(local);
}

/** Every address that belongs to the connected mailbox / login account. */
export function mailboxAddresses(credentials: Record<string, unknown> | null | undefined): string[] {
  const creds = (credentials ?? {}) as Record<string, unknown>;
  const candidates = [creds.email, creds.imapLogin, creds.smtpLogin, creds.fromEmail, creds.username];
  return Array.from(new Set(candidates
    .map((v) => normalizeReplyEmail(typeof v === 'string' ? v : ''))
    .filter((v) => EMAIL_ADDRESS_RE.test(v))));
}

export interface AutoReplyGuardInput extends InboundReplyHeaders {
  fromEmail?: string | null;
  subject?: string | null;
  mailboxEmails?: string[];
}

/**
 * Returns a stable reason code when an inbound email must not receive an
 * automatic reply, or null when it is safe to answer.
 */
export function autoReplyBlockReason(input: AutoReplyGuardInput): string | null {
  const fromEmail = normalizeReplyEmail(input.fromEmail);
  if (!fromEmail || !EMAIL_ADDRESS_RE.test(fromEmail)) return 'invalid-sender';
  if (isAutomatedSender(fromEmail)) return 'automated-sender';
  const own = new Set((input.mailboxEmails ?? []).map(normalizeReplyEmail));
  if (own.has(fromEmail)) return 'self-message';

  // RFC 3834: Auto-Submitted: no is the only value meaning a human sent it.
  const autoSubmitted = String(input.autoSubmitted ?? '').trim().toLowerCase();
  if (autoSubmitted && autoSubmitted !== 'no') return 'auto-submitted';

  // RFC 3834 / common list and bulk headers.
  const precedence = String(input.precedence ?? '').trim().toLowerCase();
  if (precedence === 'bulk' || precedence === 'list' || precedence === 'junk' || precedence === 'auto_reply') {
    return 'bulk-precedence';
  }
  if (String(input.autoResponseSuppress ?? '').trim()) return 'auto-response-suppress';
  if (String(input.listId ?? '').trim()) return 'mailing-list';

  if (AUTO_SUBJECT_RE.test(String(input.subject ?? ''))) return 'auto-subject';
  return null;
}
