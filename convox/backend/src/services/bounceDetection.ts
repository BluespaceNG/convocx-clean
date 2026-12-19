/**
 * Detect and parse inbound delivery failure notifications (DSN / bounce
 * messages) so outreach can mark the lead, suppress the address and stop the
 * remaining sequence instead of sending follow-ups into a dead mailbox.
 *
 * Conservative by design: only automated bounce senders or clear bounce
 * subjects with bounce body markers are treated as bounces, and the failed
 * recipient is parsed from DSN fields or delivery-failure phrases.
 */
export interface BounceMessageInput {
  fromEmail?: string | null;
  subject?: string | null;
  body?: string | null;
}

export interface ParsedBounce {
  recipient: string | null;
  bounceType: 'hard' | 'soft';
  reason: string;
}

const EMAIL_SRC = '[a-z0-9._%+\\-]+@[a-z0-9.\\-]+\\.[a-z]{2,}';
const EMAIL_RE = new RegExp(`^${EMAIL_SRC}$`, 'i');
const EMAIL_GLOBAL_RE = new RegExp(EMAIL_SRC, 'gi');
const AUTOMATED_LOCAL_RE = /^(?:mailer-?daemon|mail-?daemon|mailer|postmaster|bounce[s]?|mail-?delivery(?:-?subsystem)?|notifications?|no-?reply|do-?not-?reply)(?:[+._-].*)?$/i;
const AUTOMATED_FROM_RE = /^(?:mailer-?daemon|mail-?daemon|postmaster|bounce[s]?|mail-?delivery|mailer)(?:[+._-].*)?@/i;
const BOUNCE_SUBJECT_RE = /\b(?:undeliver(?:ed|able)|undeliverable mail|delivery status notification|mail delivery (?:fail(?:ed|ure)?|subsystem|incomplete)|returned mail|failure notice|delivery failure|message not delivered|could not be delivered|delivery has failed)\b/i;
const BOUNCE_BODY_CUE_RE = /(?:final-recipient\s*:|original-recipient\s*:|diagnostic-code\s*:|x-failed-recipients\s*:|status\s*:\s*[45]\.\d|this is the mail system|mail delivery subsystem|could not be delivered|message not delivered|delivery (?:has )?failed|undeliverable|recipient address rejected|user unknown|mailbox unavailable|no such user)/i;

function normalizeText(value: unknown): string {
  return String(value ?? '').replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

function cleanEmail(value: string | null | undefined): string | null {
  const email = String(value ?? '').trim().toLowerCase().replace(/^mailto:/, '').replace(/[.,;:)>'"]+$/, '');
  if (!EMAIL_RE.test(email) || email.length > 320) return null;
  return email;
}

export function extractBounceRecipient(bodyRaw: string | null | undefined, fromEmail?: string | null): string | null {
  const body = String(bodyRaw ?? '');
  const patterns = [
    /Final-Recipient\s*:\s*(?:rfc822\s*;\s*)?<?([^\s<>;,]+@[^\s<>;,]+)>?/i,
    /Original-Recipient\s*:\s*(?:rfc822\s*;\s*)?<?([^\s<>;,]+@[^\s<>;,]+)>?/i,
    /X-Failed-Recipients\s*:\s*([^\s<>;,]+@[^\s<>;,]+)/i,
    /(?:your message (?:to|for)|message (?:to|for)|delivery (?:to|for)|failed to deliver (?:your message )?to|email (?:to|for)|could not be delivered to|not delivered to)\s*:?\s*<?([^\s<>()"']+@[^\s<>()"']+)>?/i,
    /(?:recipient|recipient address|failed recipient|to address)\s*[:=]\s*<?([^\s<>()"']+@[^\s<>()"']+)>?/i,
    /<([^\s<>()"']+@[^\s<>()"']+)>\s*:\s*(?:host\b|mx\b|[45]\d\d\b|[45]\.\d)/i,
    /^.*?\b([^\s<>()"']+@[^\s<>()"']+)\b.*?(?:user unknown|no such user|mailbox unavailable|mailbox not found|does not exist|address rejected|recipient rejected|550|551|552|553|554|5\.\d\.\d|quota exceeded).*$/im,
    /^.*?(?:550|551|552|553|554|5\.\d\.\d|user unknown|no such user|mailbox unavailable|does not exist|address rejected|recipient rejected).*?\b([^\s<>()"']+@[^\s<>()"']+)\b.*$/im,
  ];
  const from = cleanEmail(fromEmail);
  const accept = (raw: string | undefined | null): string | null => {
    const email = cleanEmail(raw);
    if (!email) return null;
    const local = email.split('@')[0] ?? '';
    if (AUTOMATED_LOCAL_RE.test(local)) return null;
    if (from && email === from && !AUTOMATED_FROM_RE.test(from)) return null;
    return email;
  };
  for (const re of patterns) {
    const m = re.exec(body);
    const candidate = accept(m?.[1]);
    if (candidate) return candidate;
  }
  // Quoted original headers in a bounce report, e.g. "To: Customer <x@company.com>".
  for (const m of body.matchAll(/^(?:To|Delivered-To|Envelope-To|X-Original-To)\s*:\s*(?:[^<\r\n]*<)?([^\s<>\r\n]+@[^\s<>\r\n]+)>?/gim)) {
    const candidate = accept(m[1]);
    if (candidate) return candidate;
  }
  // Last resort: if the body names only one human email address, that is
  // almost certainly the failed recipient in a bounce report.
  const unique = new Set<string>();
  for (const m of normalizeText(body).matchAll(EMAIL_GLOBAL_RE)) {
    const candidate = accept(m[0]);
    if (candidate) unique.add(candidate);
  }
  if (unique.size === 1) return [...unique][0];
  return null;
}

export function extractBounceReason(bodyRaw: string | null | undefined): string {
  const body = String(bodyRaw ?? '');
  const lines = body.split(/\r?\n/).map((line) => line.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const priority = [
    /diagnostic-code\s*:/i,
    /status\s*:\s*[45]\.\d/i,
    /\b(?:550|551|552|553|554|450|451|452)\b/,
    /user unknown|no such user|mailbox unavailable|mailbox not found|does not exist|address rejected|recipient rejected|quota exceeded|temporary failure|permanent error|deferred|timed out/i,
  ];
  for (const re of priority) {
    const line = lines.find((l) => re.test(l));
    if (line) return line.replace(/^(?:diagnostic-code|status)\s*:\s*/i, '').slice(0, 240);
  }
  const fallback = lines.find((l) => /delivery|undeliver|bounce|recipient|message/i.test(l) && l.length >= 8);
  return (fallback || 'Delivery status notification received').slice(0, 240);
}

export function detectBounceType(bodyRaw: string | null | undefined): 'hard' | 'soft' {
  const body = String(bodyRaw ?? '');
  // Explicit DSN status/enhanced codes win over descriptive words such as
  // "mailbox full" (which can be either a 452 delay or a 552 hard failure).
  if (/(?:status\s*:\s*5\.|\b5\.\d{1,2}\.\d{1,3}\b|\b(?:550|551|552|553|554)\b)/i.test(body)) return 'hard';
  if (/(?:status\s*:\s*4\.|\b4\.\d{1,2}\.\d{1,3}\b|\b(?:421|450|451|452)\b|temporary (?:error|failure)|try again later|deferred|greylist|rate limit|timed out)/i.test(body)) return 'soft';
  if (/(?:permanent (?:error|failure)|user unknown|no such user|mailbox (?:unavailable|not found|does not exist|disabled)|does not exist|address rejected|recipient rejected|account (?:disabled|deactivated)|domain not found)/i.test(body)) return 'hard';
  if (/mailbox full/i.test(body)) return 'soft';
  return 'hard';
}

export function parseBounceMessage(input: BounceMessageInput): ParsedBounce | null {
  const from = String(input.fromEmail ?? '').trim().toLowerCase();
  const subject = normalizeText(input.subject);
  const body = String(input.body ?? '');
  const automatedFrom = AUTOMATED_FROM_RE.test(from);
  const subjectHit = BOUNCE_SUBJECT_RE.test(subject);
  const bodyCue = BOUNCE_BODY_CUE_RE.test(body);
  if (!automatedFrom && !(subjectHit && bodyCue)) return null;
  if (!automatedFrom && !subjectHit) return null;
  const recipient = extractBounceRecipient(body, from);
  return {
    recipient,
    bounceType: detectBounceType(body),
    reason: extractBounceReason(body),
  };
}
