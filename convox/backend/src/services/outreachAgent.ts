/**
 * Growth / outreach agent — Phase 1.
 *
 * Pipeline per lead:
 *   import → public website research → AI (or deterministic heuristic)
 *   qualification + 3-email draft sequence → human approval → send from a
 *   connected email mailbox → reply detected by email ingest.
 *
 * Safety: website fetches are public-HTTP only (DNS + private-IP guard,
 * redirect re-validation, response size cap, timeout). AI is optional: when
 * no OpenAI key / AI credits are available we use a transparent template
 * fallback and record the ledger mode honestly.
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import type { Pool } from 'pg';
import type { Db } from './conversations';
import { sendMessage as localSendMessage } from './conversations';
import { sendEmailReply } from './emailIngest';
import { decryptCredentials } from '../utils/crypto';
import { logger } from '../config/logger';
import { buildBrandVoicePrompt } from './brandVoice';
import { buildGrowthPlaybookPrompt, humanizeAiCopy, loadGrowthPlaybook, splitPlaybookList, type GrowthPlaybook } from './growthPlaybook';
import { autoScheduleNextFollowUp } from './outreachSchedule';
import { ensureBookingLink } from './meetings';
import { domainFromEmail, isSuppressed } from './outreachSuppression';
import { effectiveWarmupCap, selectRotationCandidate, type MailboxRotationRow } from './outreachMailboxes';
import { resolveUserDisplayName } from './senderIdentity';
import { verifyEmailAddress, isPlaceholderEmailAddress, hasValidEmailTld, isFreeEmailDomain } from './emailVerification';
import { recordAiUsage, usageFromOpenAi } from './aiUsageLedger';
import { assignAbVariant, normalizeCampaignAb } from './growthAbTests';

export class OutreachError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'OutreachError';
    this.status = status;
    this.code = code;
  }
}

export interface OutreachLeadRow {
  id: string;
  campaign_id: string;
  account_id: string;
  workspace_id: string | null;
  contact_id: string | null;
  conversation_id: string | null;
  owner_id?: string | null;
  company_name: string;
  domain: string | null;
  website_url: string | null;
  contact_name: string | null;
  contact_title: string | null;
  contact_email: string | null;
  location: string | null;
  industry: string | null;
  source: string;
  source_ref: string | null;
  status: string;
  score: number | null;
  fit_reasons: string[];
  research: Record<string, unknown>;
  research_error: string | null;
  is_hot: boolean;
  approved_at: string | null;
  approved_by: string | null;
  replied_at: string | null;
  last_reply_at: string | null;
  last_activity_at: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  campaign_name?: string | null;
  campaign_channel_id?: string | null;
  ab_test_enabled?: boolean | null;
  ab_subject_b?: string | null;
  ab_body_b?: string | null;
  ab_followup_subject_b?: string | null;
  ab_followup_body_b?: string | null;
  ab_followup2_subject_b?: string | null;
  ab_followup2_body_b?: string | null;
  ab_split_percent?: number | null;
  ab_winner?: string | null;
  ab_variant?: string | null;
  soft_bounce_count?: number | null;
  last_soft_bounce_at?: string | null;
  bounce_paused_at?: string | null;
}

export interface OutreachDraftRow {
  id: string;
  lead_id: string;
  step: number;
  kind: string;
  subject: string;
  body: string;
  status: string;
  approved_at: string | null;
  sent_at: string | null;
  conversation_id: string | null;
  provider_message_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface LeadResearchInput {
  company_name: string;
  domain?: string | null;
  website_url?: string | null;
  contact_name?: string | null;
  contact_title?: string | null;
  contact_email?: string | null;
  location?: string | null;
  industry?: string | null;
}

export interface SiteExtract {
  url: string;
  domain: string;
  title: string;
  description: string;
  headings: string[];
  text: string;
  emails: string[];
  links: string[];
  linkedinUrl?: string;
  decisionMakers?: DecisionMaker[];
}

export interface DecisionMaker {
  name: string;
  title: string;
  sourceUrl?: string;
}

export interface OutreachResearch {
  url?: string;
  domain?: string | null;
  title?: string;
  description?: string;
  headings?: string[];
  textExcerpt?: string;
  emails?: string[];
  linkedinUrl?: string;
  decisionMakers?: DecisionMaker[];
  pages?: Array<{ url: string; title?: string; description?: string; headings?: string[] }>;
  fetchedAt?: string;
  error?: string;
  note?: string;
  qualificationSource?: string;
  qualifyThreshold?: number;
  scoreBreakdown?: Array<{ label: string; points: number }> | null;
}

export interface DraftSpec {
  step: number;
  kind: string;
  subject: string;
  body: string;
}

export interface QualificationDraft {
  score: number;
  summary: string;
  reasons: string[];
  industry?: string | null;
  location?: string | null;
  contactEmail?: string | null;
  drafts: DraftSpec[];
  source: 'ai' | 'heuristic';
  scoreBreakdown?: Array<{ label: string; points: number }>;
}

export interface ProcessLeadContext {
  accountId: string;
  workspaceId: string | null;
  userId: string;
  campaignName?: string | null;
  senderName?: string;
  apiKey?: string | null;
  aiAllowed?: boolean;
  brandVoice?: Record<string, unknown> | null;
  playbook?: GrowthPlaybook | null;
}

const BLOCKED_EMAIL_RE = /^(no-?reply|do-?not-?reply|postmaster|abuse)@/i;

/** Normalize a domain/website input to a bare lowercase hostname. */
export function normalizeDomainValue(input: string): string | null {
  let raw = String(input ?? '').trim().toLowerCase();
  if (!raw) return null;
  raw = raw.replace(/^https?:\/\//, '').replace(/^www\./, '');
  raw = raw.split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/\.$/, '');
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(raw)) {
    return null;
  }
  return raw;
}

/** Turn a website/domain input into an http(s) URL (or null when invalid). */
export function websiteUrlFromInput(input: string): string | null {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  try {
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
    const url = new URL(hasScheme ? raw : `https://${raw}`);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!normalizeDomainValue(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function isPrivateIp(ip: string): boolean {
  const raw = String(ip ?? '').trim().toLowerCase();
  if (!raw) return true;
  if (raw === '::1' || raw === '::' || raw.startsWith('fe80:') || raw.startsWith('fc') || raw.startsWith('fd') || raw.startsWith('ff')) {
    return true;
  }
  const v4 = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  if (net.isIPv4(v4)) {
    const [a, b] = v4.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  return false;
}

export type LookupLike = (hostname: string) => Promise<Array<{ address: string }>>;
export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

async function assertPublicHttpUrl(raw: string, lookupImpl?: LookupLike): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid website URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only public http(s) websites can be researched');
  if (url.username || url.password) throw new Error('Website URL must not contain credentials');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Private/local hosts cannot be researched');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Private network addresses cannot be researched');
    return url;
  }
  const lookup = lookupImpl ?? ((h: string) => dns.lookup(h, { all: true }));
  let addrs: Array<{ address: string }>;
  try {
    addrs = await lookup(host);
  } catch {
    throw new Error(`Could not resolve website host ${host}`);
  }
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) {
    throw new Error('Website host resolves to a private address');
  }
  return url;
}

function decodeEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));
}

function cleanText(input: string): string {
  return decodeEntities(input).replace(/\s+/g, ' ').trim();
}

function metaContent(html: string, key: string): string {
  const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${key}["']`, 'i');
  const m = re1.exec(html) ?? re2.exec(html);
  return m ? cleanText(m[1]) : '';
}

function stripNonContentBlocks(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?(?:<\/script\s*>|(?=<\/head\s*>)|$)/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?(?:<\/style\s*>|(?=<\/head\s*>)|$)/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?(?:<\/noscript\s*>|$)/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?(?:<\/svg\s*>|$)/gi, ' ')
    .replace(/<template\b[^>]*>[\s\S]*?(?:<\/template\s*>|$)/gi, ' ')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ');
}

/** Remove stylesheet/CSS leftovers and markup-ish noise from extracted text. */
function sanitizeVisibleText(input: string): string {
  let text = String(input ?? '');
  text = text.replace(/[^{}]{0,200}\{[^{}]{0,4000}\}/g, ' ');
  text = text.replace(/\b(?:display|position|top|right|bottom|left|margin(?:-[a-z]+)?|padding(?:-[a-z]+)?|font(?:-[a-z]+)?|line-height|letter-spacing|text-align|text-decoration|background(?:-[a-z]+)?|color|border(?:-[a-z]+)?|border-radius|transform|transition|animation|box-shadow|opacity|overflow|z-index|width|height|min-width|min-height|max-width|max-height|flex(?:-[a-z]+)?|grid(?:-[a-z]+)?|gap|align-items|justify-content|place-[a-z]+|cursor|content|visibility|white-space)\s*:[^;{}]{1,300};?/gi, ' ');
  text = text.replace(/@(?:media|font-face|keyframes|supports)[^{;]*[{;]?/gi, ' ');
  text = text.replace(/\.(?:[a-zA-Z_-]{2,})[-_a-zA-Z0-9]*\s*\{[^{}]*\}/g, ' ');
  text = text.replace(/--[a-zA-Z0-9-]+\s*:[^;{}]+;?/g, ' ');
  return text.replace(/\s+/g, ' ').trim();
}

function isUsefulVisibleText(text: string, minLetters = 20): boolean {
  const clean = String(text ?? '').trim();
  if (clean.length < Math.min(minLetters, 4)) return false;
  if (/[{}]/.test(clean)) return false;
  if (/(?:webkit-|font-variation-settings|display\s*:|var\(--)/i.test(clean)) return false;
  const letters = (clean.match(/[A-Za-z]/g) ?? []).length;
  return letters >= minLetters && letters / clean.length >= 0.4;
}

function decodeCloudflareEmail(hex: string): string | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length < 4 || hex.length % 2 !== 0) return null;
  const key = parseInt(hex.slice(0, 2), 16);
  let out = '';
  for (let i = 2; i < hex.length; i += 2) {
    const charCode = parseInt(hex.slice(i, i + 2), 16) ^ key;
    if (!Number.isFinite(charCode)) return null;
    out += String.fromCharCode(charCode);
  }
  return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(out) ? out : null;
}

function pickLinkedInUrl(links: string[]): string | undefined {
  const matches = links.filter((link) => /(?:^|\/\/)(?:[a-z]{2,3}\.)?linkedin\.com\/(?:company|school|in)\/[^?#]+/i.test(link));
  if (matches.length === 0) return undefined;
  const company = matches.find((link) => /linkedin\.com\/company\//i.test(link));
  return (company ?? matches[0]).slice(0, 500);
}

const ROLE_TITLE_RE = /\b(founder|co[- ]?founder|chief executive(?: officer)?|ceo|chief operating officer|coo|chief marketing officer|cmo|managing director|director|owner|partner|principal|president|general manager|practice manager|operations manager|marketing manager|sales manager|business development manager|head of [a-z][a-z &-]{2,45})\b/i;

const NAME_PARTICLES = new Set(['de', 'del', 'dela', 'van', 'von', 'der', 'den', 'da', 'di', 'du', 'la', 'le', 'bin', 'ibn', 'al', 'el']);

function likelyPersonName(value: string): boolean {
  const name = String(value ?? '').replace(/[|,•·]+$/g, '').trim();
  if (name.length < 3 || name.length > 80) return false;
  if (/[0-9@/:{}]/.test(name)) return false;
  if (/\b(founder|director|manager|team|about|contact|email|phone|read more|learn more|our |the |meet |leadership|management|company|services?|provider|solution|platform|product|certified|partner and)\b/i.test(name)) return false;
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 5) return false;
  const allUpper = name === name.toUpperCase();
  return words.every((w) => {
    if (!/^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'’.-]*$/.test(w)) return false;
    if (NAME_PARTICLES.has(w.toLowerCase())) return true;
    if (allUpper) return true;
    return /^[A-ZÀ-ÖØ-Þ]/.test(w);
  });
}

function extractDecisionMakersFromHtml(rawHtml: string, pageUrl: string): DecisionMaker[] {
  const reviewedContent = stripReviewContexts(String(rawHtml ?? ''));
  const content = stripNonContentBlocks(reviewedContent);
  const blocks: Array<{ text: string; reviewContext: boolean }> = [];
  for (const m of content.matchAll(/<(h[1-4]|p|li|strong|b|span|figcaption)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const text = sanitizeVisibleText(cleanText(m[2].replace(/<[^>]+>/g, ' '))).slice(0, 240);
    if (!text || blocks[blocks.length - 1]?.text === text) continue;
    const index = m.index ?? 0;
    // Testimonial authors often sit immediately after a removed blockquote or
    // review card (e.g. Tailwind marketing pages). Skip nearby blocks.
    const context = reviewedContent.slice(Math.max(0, index - 1600), index);
    const reviewContext = context.includes(REVIEW_SECTION_MARKER);
    if (text.length >= 2) blocks.push({ text, reviewContext });
    if (blocks.length >= 500) break;
  }
  const out: DecisionMaker[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < blocks.length; i += 1) {
    const { text: block, reviewContext } = blocks[i];
    if (reviewContext) continue;
    const match = ROLE_TITLE_RE.exec(block);
    if (!match) continue;
    const before = block.slice(0, match.index).replace(/[\s,|•·:–—-]+$/g, '').trim();
    const titleRaw = block.slice(match.index).replace(/^[\s,|•·:–—-]+/g, '').trim();
    const title = titleRaw.split(/\s{2,}|\||•|·|[.;](?:\s|$)/)[0].trim().slice(0, 100);
    let name = likelyPersonName(before) ? before : '';
    if (!name && i > 0 && !blocks[i - 1].reviewContext && likelyPersonName(blocks[i - 1].text)) name = blocks[i - 1].text;
    if (!name && i > 1 && !blocks[i - 2].reviewContext && likelyPersonName(blocks[i - 2].text)) name = blocks[i - 2].text;
    if (!name) continue;
    if (/\b[A-Za-z]\.?$/.test(name.split(/\s+/).pop() ?? '')) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, title: title || match[0], sourceUrl: pageUrl });
    if (out.length >= 10) break;
  }
  return out;
}

/** Collect public emails from mailto/plain text, Cloudflare data-cfemail and JSON-LD. */
const REVIEW_SECTION_MARKER = '__CCX_REVIEW_SECTION_REMOVED__';

function stripReviewContexts(html: string): string {
  let out = String(html ?? '').replace(/<blockquote\b[^>]*>[\s\S]*?<\/blockquote>/gi, ` ${REVIEW_SECTION_MARKER} `);
  const reviewTagRe = /<(div|section|article|figure|li|aside)\b[^>]*(?:class|id|data-[a-z-]+)=["'][^"']*(?:testimonial|testimonials|customer-story|customer-review|review-card|case-study|quote-card|testimonial-card)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi;
  for (let i = 0; i < 3; i += 1) out = out.replace(reviewTagRe, ` ${REVIEW_SECTION_MARKER} `);
  return out;
}

function collectEmailsFromHtml(rawInput: string, pageUrl?: string): string[] {
  const raw = stripReviewContexts(String(rawInput ?? ''));
  const found: string[] = [];
  const push = (value: string) => {
    const email = value.trim().toLowerCase().replace(/^mailto:/, '').split(/[?&#]/)[0];
    if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) return;
    if (/[{}<>]/.test(email) || email.length > 320) return;
    if (BLOCKED_EMAIL_RE.test(email)) return;
    if (/\.(png|jpe?g|gif|webp|svg|js|css)$/i.test(email)) return;
    if (isPlaceholderEmailAddress(email)) return;
    const domain = email.split('@')[1] ?? '';
    if (!hasValidEmailTld(domain)) return;
    if (!found.includes(email) && found.length < 12) found.push(email);
  };
  const decodedRaw = decodeEntities(String(raw ?? ''));
  // Require token boundaries so text like "emailhello@..." or CSS fragments do
  // not merge into a longer fake address before validation.
  for (const m of decodedRaw.matchAll(/(?<![a-z0-9._%+-])(?:mailto:)?([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})(?![a-z0-9-])/gi)) push(m[1]);
  for (const m of String(raw ?? '').matchAll(/(?:data-cfemail=["']?|\/cdn-cgi\/l\/email-protection#)([0-9a-f]+)/gi)) {
    const decoded = decodeCloudflareEmail(m[1]);
    if (decoded) push(decoded);
  }
  const jsonish = decodedRaw.replace(/\\u0040/gi, '@').replace(/\s*\[at\]\s*/gi, '@').replace(/\s*\[dot\]\s*/gi, '.');
  for (const m of jsonish.matchAll(/["']email["']\s*:\s*["']([^"']+)["']/gi)) push(m[1]);
  const siteDomain = pageUrl ? normalizeDomainValue(pageUrl) : null;
  const matchesSite = (email: string) => {
    if (!siteDomain) return false;
    const d = email.split('@')[1] ?? '';
    return d === siteDomain || d.endsWith(`.${siteDomain}`) || siteDomain.endsWith(`.${d}`);
  };
  const sameSite = found.filter(matchesSite);
  const freeInboxes = found.filter((email) => isFreeEmailDomain(email.split('@')[1] ?? ''));
  // Keep free consumer inboxes: many genuine small businesses (and prospects
  // buying custom email services) publish a Gmail/Yahoo address as their
  // contact. Prefer company-domain emails first, then free inboxes.
  const preferred = [...sameSite, ...freeInboxes.filter((email) => !sameSite.includes(email))];
  if (preferred.length > 0) return preferred;
  const other = found.filter((email) => !isFreeEmailDomain(email.split('@')[1] ?? ''));
  return other.length > 0 ? other : [];
}

/** Pure-ish HTML extraction for public pages. */
export function extractSiteResearch(html: string, pageUrl: string): SiteExtract {
  const raw = String(html ?? '');
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw);
  const title = sanitizeVisibleText(cleanText(titleMatch?.[1] ?? ''));
  const description = sanitizeVisibleText(metaContent(raw, 'description') || metaContent(raw, 'og:description') || '');
  const headings: string[] = [];
  for (const m of raw.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)) {
    const h = sanitizeVisibleText(cleanText(stripNonContentBlocks(m[1]).replace(/<[^>]+>/g, ' ')));
    if (h && h.length <= 180 && isUsefulVisibleText(h, 4) && !headings.includes(h)) headings.push(h);
    if (headings.length >= 10) break;
  }
  const withoutChrome = stripNonContentBlocks(raw);
  const bodyStart = withoutChrome.search(/<body\b[^>]*>/i);
  const body = bodyStart >= 0 ? withoutChrome.slice(bodyStart) : withoutChrome;
  // Prefer readable paragraph / list / heading blocks over raw navigation and
  // fallback to stripped visible text for pages without semantic blocks.
  const blocks: string[] = [];
  for (const m of body.matchAll(/<(h[1-4]|p|li|blockquote|figcaption)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const text = sanitizeVisibleText(cleanText(stripNonContentBlocks(m[2]).replace(/<[^>]+>/g, ' ')));
    const minLetters = /^h[1-4]$/i.test(m[1]) ? 4 : 20;
    if (isUsefulVisibleText(text, minLetters) && !blocks.includes(text)) blocks.push(text.slice(0, 700));
    if (blocks.join(' ').length >= 6000) break;
  }
  const fallback = sanitizeVisibleText(cleanText(body.replace(/<[^>]+>/g, ' ')));
  const visible = (blocks.length >= 2 ? blocks.join(' ') : (isUsefulVisibleText(fallback) ? fallback : blocks.join(' '))).slice(0, 6000);
  const emails = collectEmailsFromHtml(raw, pageUrl);
  const links: string[] = [];
  try {
    const base = new URL(pageUrl);
    for (const m of raw.matchAll(/<a[^>]+href=["']([^"'#]+)["']/gi)) {
      try {
        const resolved = new URL(decodeEntities(m[1]), base);
        if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
          if (!links.includes(resolved.toString())) links.push(resolved.toString());
        }
      } catch { /* skip malformed href */ }
      if (links.length >= 60) break;
    }
  } catch { /* invalid base */ }
  const domain = normalizeDomainValue(pageUrl) ?? '';
  return {
    url: pageUrl,
    domain,
    title,
    description,
    headings,
    text: visible,
    emails,
    links,
    linkedinUrl: pickLinkedInUrl(links),
    decisionMakers: extractDecisionMakersFromHtml(raw, pageUrl),
  };
}

export interface FetchPageOptions {
  fetchImpl?: FetchLike;
  lookupImpl?: LookupLike;
  timeoutMs?: number;
}

async function fetchPublicPage(rawUrl: string, opts: FetchPageOptions = {}): Promise<{ url: string; html: string }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 4500;
  let current = rawUrl;
  for (let hop = 0; hop < 4; hop += 1) {
    const url = await assertPublicHttpUrl(current, opts.lookupImpl);
    const res = await fetchImpl(url.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': 'ConvoCX-Research/1.0 (+https://convocx.com)', Accept: 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('Website redirect missing location');
      current = new URL(loc, url).toString();
      continue;
    }
    if (!res.ok) throw new Error(`Website responded HTTP ${res.status}`);
    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    if (ct && !/text\/html|application\/xhtml\+xml|text\/plain/.test(ct)) {
      throw new Error(`Website is not HTML (${ct.split(';')[0]})`);
    }
    const html = (await res.text()).slice(0, 350_000);
    return { url: url.toString(), html };
  }
  throw new Error('Too many redirects');
}

function pickFollowUpLinks(links: string[], baseUrl: string, max = 2): string[] {
  try {
    const base = new URL(baseUrl);
    const candidates: Array<{ url: string; priority: number; index: number }> = [];
    for (let i = 0; i < links.length; i += 1) {
      try {
        const u = new URL(links[i]);
        if (u.hostname !== base.hostname) continue;
        if (u.pathname === base.pathname || u.pathname === '/') continue;
        const path = u.pathname.toLowerCase();
        let priority = 99;
        if (/contact|get-in-touch|reach-us/.test(path)) priority = 0;
        else if (/leadership|our-team|team|management|people|directors|partners|practitioners|doctors/.test(path)) priority = 1;
        else if (/about|who-we-are|our-story/.test(path)) priority = 2;
        else if (/services|solutions|what-we-do|treatments/.test(path)) priority = 3;
        else if (/company/.test(path)) priority = 4;
        if (priority === 99) continue;
        candidates.push({ url: u.toString(), priority, index: i });
      } catch { /* skip malformed */ }
    }
    candidates.sort((a, b) => a.priority - b.priority || a.index - b.index);
    const out: string[] = [];
    for (const c of candidates) {
      if (!out.includes(c.url)) out.push(c.url);
      if (out.length >= max) break;
    }
    return out;
  } catch { return []; }
}

/** Fetch homepage + one relevant internal page and extract research facts. */
export async function crawlWebsite(
  rawUrl: string,
  opts: FetchPageOptions = {},
): Promise<{ research: OutreachResearch; extract: SiteExtract }> {
  const start = websiteUrlFromInput(rawUrl);
  if (!start) throw new Error('Invalid website URL');
  const requestedDomain = normalizeDomainValue(start);
  const first = await fetchPublicPage(start, opts);
  let extract = extractSiteResearch(first.html, first.url);
  const signInLike = /(?:accounts\.google\.com|\/(?:signin|servicelogin|login|auth)(?:[/?#]|$))/i.test(first.url)
    || (/^(sign in|log in|signin)/i.test(extract.title) && extract.text.length < 320);
  const pages: Array<{ url: string; title?: string; description?: string; headings?: string[] }> = [{
    url: start,
    ...(extract.title ? { title: extract.title } : {}),
    ...(extract.description ? { description: extract.description } : {}),
    ...(extract.headings.length ? { headings: extract.headings.slice(0, 5) } : {}),
  }];
  if (signInLike) {
    const title = /sign in|log in/i.test(extract.title) ? '' : extract.title;
    const description = /sign in|log in/i.test(extract.description) ? '' : extract.description;
    const headings = extract.headings.filter((h) => !/sign in|log in/i.test(h));
    const research: OutreachResearch = {
      url: start,
      domain: requestedDomain,
      ...(title ? { title } : {}),
      ...(description ? { description } : {}),
      headings,
      textExcerpt: '',
      emails: [],
      pages: [{ url: start, ...(title ? { title } : {}), ...(description ? { description } : {}) }],
      fetchedAt: new Date().toISOString(),
      note: 'The public homepage redirects to a sign-in wall, so there is little public content to research. Add a public website or refine the details manually.',
    };
    return { research, extract: { ...extract, title, description, headings, text: '' } };
  }
  let combinedText = extract.text;
  let combinedHeadings = [...extract.headings];
  const emails = [...extract.emails];
  const allLinks = [...extract.links];
  const decisionMakers: DecisionMaker[] = [...(extract.decisionMakers ?? [])];
  const addDecisionMakers = (list: DecisionMaker[] | undefined) => {
    for (const person of list ?? []) {
      if (decisionMakers.length >= 12) break;
      if (!decisionMakers.some((p) => p.name.toLowerCase() === person.name.toLowerCase())) decisionMakers.push(person);
    }
  };
  const followUps = pickFollowUpLinks(extract.links, first.url, 3);
  for (const followUp of followUps) {
    try {
      const second = await fetchPublicPage(followUp, opts);
      const ex = extractSiteResearch(second.html, second.url);
      pages.push({
        url: second.url,
        ...(ex.title ? { title: ex.title } : {}),
        ...(ex.description ? { description: ex.description } : {}),
        ...(ex.headings.length ? { headings: ex.headings.slice(0, 5) } : {}),
      });
      combinedText = `${combinedText} ${ex.text}`.slice(0, 7000);
      combinedHeadings = [...new Set([...combinedHeadings, ...ex.headings])].slice(0, 12);
      allLinks.push(...ex.links);
      addDecisionMakers(ex.decisionMakers);
      for (const e of ex.emails) if (!emails.includes(e) && emails.length < 8) emails.push(e);
      if (!extract.description && ex.description) extract = { ...extract, description: ex.description };
      if (emails.length > 0 && decisionMakers.length > 0 && pages.length >= 2) break;
    } catch { /* secondary page is best-effort */ }
  }
  // If no public email was found in the linked pages, probe common contact
  // paths once. This stays same-origin and bounded so research remains fast.
  if (emails.length === 0 && /^https?:\/\//i.test(start)) {
    try {
      const origin = new URL(start).origin;
      for (const path of ['/contact', '/contact-us']) {
        try {
          const page = await fetchPublicPage(`${origin}${path}`, opts);
          const ex = extractSiteResearch(page.html, page.url);
          pages.push({ url: page.url, ...(ex.title ? { title: ex.title } : {}), ...(ex.description ? { description: ex.description } : {}), ...(ex.headings.length ? { headings: ex.headings.slice(0, 5) } : {}) });
          allLinks.push(...ex.links);
          addDecisionMakers(ex.decisionMakers);
          for (const e of ex.emails) if (!emails.includes(e) && emails.length < 8) emails.push(e);
          if (emails.length > 0) break;
        } catch { /* optional common contact path */ }
      }
    } catch { /* invalid origin */ }
  }
  const research: OutreachResearch = {
    url: start,
    domain: requestedDomain ?? normalizeDomainValue(first.url),
    title: extract.title || undefined,
    description: extract.description || undefined,
    headings: combinedHeadings.slice(0, 8),
    textExcerpt: sanitizeVisibleText(combinedText.replace(/\s+/g, ' ')).slice(0, 2400),
    emails: emails.slice(0, 8),
    linkedinUrl: pickLinkedInUrl(allLinks),
    decisionMakers: decisionMakers.slice(0, 10),
    pages,
    fetchedAt: new Date().toISOString(),
  };
  return { research, extract: { ...extract, headings: combinedHeadings, emails, text: combinedText, linkedinUrl: pickLinkedInUrl(allLinks), decisionMakers } };
}

function cleanReasons(list: unknown, fallback: string[]): string[] {
  if (!Array.isArray(list)) return fallback;
  const out = list
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter(Boolean)
    .slice(0, 5);
  return out.length ? out : fallback;
}

function sanitizeDraft(d: unknown, step: number, fallback?: DraftSpec): DraftSpec | null {
  if (!d || typeof d !== 'object') return fallback ?? null;
  const obj = d as Record<string, unknown>;
  const subject = humanizeAiCopy(String(obj.subject ?? '')).slice(0, 250);
  const body = humanizeAiCopy(String(obj.body ?? '')).slice(0, 12000);
  if (!subject || !body) return fallback ?? null;
  return { step, kind: step === 1 ? 'email' : `follow_up_${step - 1}`, subject, body };
}

function renderEmailTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (match, key: string) => {
    const lookup = key.toLowerCase();
    return Object.prototype.hasOwnProperty.call(vars, lookup) ? vars[lookup] : match;
  });
}

export function renderCampaignAbBody(
  template: string,
  opts: {
    lead: Pick<OutreachLeadRow, 'company_name' | 'contact_name'>;
    research: OutreachResearch | null;
    playbook?: GrowthPlaybook | null;
    brandVoice?: Record<string, unknown> | null;
    senderName?: string | null;
  },
): string {
  const lead = opts.lead;
  const research = opts.research;
  const playbook = opts.playbook;
  const company = lead.company_name || 'this prospect';
  const firstName = (lead.contact_name ?? '').trim().split(/\s+/)[0] || 'there';
  const bv = opts.brandVoice ?? {};
  const sender = opts.senderName?.trim()
    || (typeof bv.businessName === 'string' && bv.businessName.trim() ? bv.businessName.trim() : '')
    || 'The team';
  const description = sanitizeVisibleText(research?.description ?? '');
  const excerpt = sanitizeVisibleText(research?.textExcerpt ?? '');
  const heading = (research?.headings ?? []).map((h) => sanitizeVisibleText(h)).find(Boolean) ?? '';
  const evidence = (description || excerpt || research?.title || company).trim().slice(0, 180);
  const finding = [heading ? `the “${heading}” section` : '', description || excerpt ? `the line “${evidence}”` : ''].filter(Boolean).join(' and') || research?.title || company;
  const offer = playbook?.offer?.trim() || '';
  const proof = splitPlaybookList(playbook?.proofPoints, 2)[0] ?? '';
  const cta = playbook?.cta?.trim() || `Would it be worth a quick 15-minute call to see if this could help ${company}?`;
  const vars: Record<string, string> = {
    first_name: firstName,
    name: firstName,
    company,
    finding,
    evidence,
    problem: `The usual gap for teams like ${company} is between someone showing interest and your team following up fast enough to win the enquiry.`,
    offer: offer || `We help teams like ${company} respond to enquiries faster and book more customers.`,
    value: offer || proof || `We help teams like ${company} respond to enquiries faster and book more customers.`,
    proof,
    cta,
    agenda: `On a short call I can walk through how it would work for ${company}, share a couple of ideas you can use right away, and answer your questions on setup, timing and cost.`,
    sender,
    booking_link: '{{booking_link}}',
  };
  return humanizeAiCopy(renderEmailTemplate(template, vars)).slice(0, 12000);
}

export function heuristicQualification(
  lead: LeadResearchInput,
  research: OutreachResearch | null,
  brandVoice?: Record<string, unknown> | null,
  senderName?: string,
  playbook?: GrowthPlaybook | null,
): QualificationDraft {
  const reasons: string[] = [];
  const breakdown: Array<{ label: string; points: number }> = [{ label: 'Base score', points: 42 }];
  let score = 42;
  const company = lead.company_name || lead.domain || 'this prospect';
  const researchDescription = sanitizeVisibleText(research?.description ?? '');
  const researchExcerpt = sanitizeVisibleText(research?.textExcerpt ?? '');
  const researchHeadings = (research?.headings ?? []).map((h) => sanitizeVisibleText(h)).filter(Boolean);
  const hasSite = Boolean(research?.title || researchDescription || researchExcerpt);
  if (hasSite) {
    score += 18;
    breakdown.push({ label: 'Public website reachable', points: 18 });
    const titleBits = [research?.title, researchDescription].filter(Boolean).join(', ');
    reasons.push(`Public website reachable${titleBits ? `: ${String(titleBits).slice(0, 110)}` : ` (${research?.domain ?? 'site'})`}`);
  } else if (research?.note) {
    reasons.push('Public website only showed a sign-in wall; qualification uses imported details and fit context');
  } else {
    reasons.push('No public website content was found, so qualification uses the imported company and contact details');
  }
  const wordCount = researchExcerpt.split(/\s+/).filter(Boolean).length;
  if (wordCount >= 40) {
    score += 8;
    breakdown.push({ label: 'Enough public site detail for personalisation', points: 8 });
    const heading = researchHeadings[0];
    reasons.push(heading ? `Site highlights “${heading.slice(0, 80)}”` : 'Website has enough public detail for personalization');
  }
  const email = lead.contact_email || research?.emails?.[0] || '';
  if (email) {
    score += 12;
    breakdown.push({ label: 'Contact email available', points: 12 });
    reasons.push(`Contact email available (${email})`);
  } else {
    reasons.push('No public email found yet; add a contact email before sending');
  }
  if (lead.contact_name) {
    score += 5;
    breakdown.push({ label: 'Named contact person', points: 5 });
  }
  if (lead.location || lead.industry) {
    score += 5;
    breakdown.push({ label: 'Industry or location context', points: 5 });
    reasons.push(`Context available: ${[lead.industry, lead.location].filter(Boolean).join(' · ')}`);
  }
  const text = `${research?.title ?? ''} ${researchDescription} ${researchExcerpt}`.toLowerCase();
  const intentWords = ['book', 'appointment', 'consult', 'service', 'clinic', 'agency', 'studio', 'store', 'quote', 'contact', 'solution', 'customer', 'team'];
  const hit = intentWords.find((w) => text.includes(w));
  if (hit) {
    score += 6;
    breakdown.push({ label: `Site language matches outreach context (“${hit}”)`, points: 6 });
    reasons.push(`Site language matches outreach context (“${hit}”)`);
  }
  const rawScore = score;
  score = Math.max(10, Math.min(96, score));
  const capAdjustment = score - rawScore;
  if (capAdjustment !== 0) breakdown.push({ label: capAdjustment < 0 ? 'Score capped at 96' : 'Minimum score floor', points: capAdjustment });

  const summary = researchDescription
    || research?.title
    || `Imported prospect${lead.industry ? ` in ${lead.industry}` : ''}${lead.location ? ` · ${lead.location}` : ''}.`;
  const industry = lead.industry || null;
  const location = lead.location || null;
  const firstName = (lead.contact_name ?? '').trim().split(/\s+/)[0] || 'there';
  const bv = brandVoice ?? {};
  const senderBusiness = typeof bv.businessName === 'string' && bv.businessName.trim() ? bv.businessName.trim() : '';
  const mission = typeof bv.mission === 'string' && bv.mission.trim() ? bv.mission.trim() : '';
  const sender = senderName?.trim() || senderBusiness || 'The team';
  const evidence = (researchDescription || researchExcerpt || research?.title || '').trim().slice(0, 180);
  const heading = researchHeadings.find((h) => h && h.trim())?.slice(0, 120) || '';
  const specificFinding = [heading ? `the “${heading}” section` : '', evidence ? `the line “${evidence}”` : '']
    .filter(Boolean).join(' and ');
  const evidenceLine = specificFinding
    ? `I looked at ${company} and noticed ${specificFinding}.`
    : research?.note
      ? `I tried to check ${company}'s public website, but it only shows a sign-in page, so I could not see your services there.`
      : `I looked at ${company} and had a quick look at what you offer.`;
  const playbookOffer = playbook?.offer?.trim() ?? '';
  const proofPoint = splitPlaybookList(playbook?.proofPoints, 2)[0] ?? '';
  const valueLine = playbookOffer
    ? `${playbookOffer}${proofPoint ? ` ${proofPoint}` : ''}`
    : mission
      ? mission
      : proofPoint || `We help teams like ${company} turn more conversations into booked customers without adding manual follow-up work.`;
  const focusArea = /book|appointment|schedul|clinic|physio|dental|salon|studio|spa/i.test(text)
    ? 'enquiries turning into booked appointments'
    : /price|pricing|plan|quote/i.test(text)
      ? 'quotes and pricing questions'
      : /service|solution|product|treatment/i.test(text)
        ? 'questions about your services'
        : 'new enquiries';
  const problemLine = specificFinding
    ? `From that, the likely gap is between someone showing interest and your team following up fast enough to win the ${focusArea}.`
    : `The usual gap for teams like ${company} is between someone showing interest and your team following up fast enough to win the ${focusArea}.`;
  const ctaLine = playbook?.cta?.trim()
    || `Would it be worth a quick 15-minute call to see if this could help ${company}?`;
  const agendaLine = `On a short call I can walk through how it would work for ${company}, share a couple of ideas you can use right away, and answer your questions on setup, timing and cost.`;
  const subjectFinding = (heading || evidence || '').replace(/[“”"']/g, '').replace(/\s+/g, ' ').replace(/[.,;:!?]+$/, '').trim().slice(0, 54);
  const firstSubject = subjectFinding
    ? `A note on ${company}: ${subjectFinding}`
    : research?.note
      ? `Quick note for ${company}`
      : `Idea for ${company}`;
  const defaultFirstBody = `Hi ${firstName},\n\n${evidenceLine}\n\n${valueLine} ${problemLine}\n\n${ctaLine} ${agendaLine}\n\nBest,\n${sender}`;

  const templateVars: Record<string, string> = {
    first_name: firstName,
    name: firstName,
    company,
    finding: specificFinding || research?.title || company,
    evidence: evidence || company,
    problem: problemLine,
    offer: playbookOffer || valueLine,
    value: valueLine,
    proof: proofPoint,
    cta: ctaLine,
    agenda: agendaLine,
    sender,
    booking_link: '{{booking_link}}',
  };
  const customSubject = playbook?.firstEmailSubject?.trim()
    ? humanizeAiCopy(renderEmailTemplate(playbook.firstEmailSubject.trim(), templateVars)).slice(0, 250)
    : '';
  const customBody = playbook?.firstEmailBody?.trim()
    ? humanizeAiCopy(renderEmailTemplate(playbook.firstEmailBody.trim(), templateVars)).slice(0, 12000)
    : '';
  const firstSubjectFinal = customSubject || firstSubject;
  const firstBodyFinal = customBody || defaultFirstBody;

  const drafts: DraftSpec[] = [
    {
      step: 1,
      kind: 'email',
      subject: firstSubjectFinal.slice(0, 250),
      body: firstBodyFinal,
    },
    {
      step: 2,
      kind: 'follow_up_1',
      subject: `Re: ${firstSubjectFinal}`.slice(0, 250),
      body: `Hi ${firstName},\n\nJust following up on my note about ${company}. If improving follow-up or customer response time is on your radar, I’d be happy to share a couple of practical ideas.\n\nWorth a short chat?\n\nBest,\n${sender}`,
    },
    {
      step: 3,
      kind: 'follow_up_2',
      subject: `Re: ${firstSubjectFinal}`.slice(0, 250),
      body: `Hi ${firstName},\n\nOne last note on this. If now isn’t the right time, no problem at all. If it’s useful later, just reply and I’ll send over a quick overview.\n\nIf this isn’t relevant, reply “not interested” and I won’t follow up again.\n\nBest,\n${sender}`,
    },
  ];
  return {
    score,
    summary: summary.slice(0, 500),
    reasons,
    industry,
    location,
    contactEmail: email || null,
    drafts,
    source: 'heuristic',
    scoreBreakdown: breakdown,
  };
}

function parseAiOutreach(raw: string): Partial<QualificationDraft> | null {
  let text = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced) text = fenced[1].trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    const draftsRaw = Array.isArray(obj.drafts) ? obj.drafts : [];
    const drafts: DraftSpec[] = [];
    for (let step = 1; step <= 3; step += 1) {
      const found = draftsRaw.find((d) => Number((d as Record<string, unknown>)?.step) === step) ?? draftsRaw[step - 1];
      const sanitized = sanitizeDraft(found, step);
      if (sanitized) drafts.push(sanitized);
    }
    return {
      score: Number.isFinite(Number(obj.score)) ? Math.max(0, Math.min(100, Number(obj.score))) : undefined,
      summary: typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 500) : undefined,
      reasons: Array.isArray(obj.reasons) ? obj.reasons.filter((r): r is string => typeof r === 'string').map((r) => r.trim()).filter(Boolean).slice(0, 5) : undefined,
      industry: typeof obj.industry === 'string' && obj.industry.trim() ? obj.industry.trim().slice(0, 120) : undefined,
      location: typeof obj.location === 'string' && obj.location.trim() ? obj.location.trim().slice(0, 255) : undefined,
      drafts,
      source: 'ai',
    };
  } catch {
    return null;
  }
}

export interface WinningDraftExample {
  step: number;
  subject: string;
  body: string;
}

/**
 * Lightweight learning loop: pull a tiny set of sent drafts from prospects
 * who replied positively in this workspace and use them as style references
 * in future prompts. No fine-tuning and capped at two short examples so token
 * cost stays predictable. Email content is never copied verbatim as claims.
 */
export async function getWinningExamples(
  pg: Db,
  accountId: string,
  workspaceId: string | null,
  limit = 2,
): Promise<WinningDraftExample[]> {
  try {
    const safeLimit = Math.max(1, Math.min(3, limit));
    const { rows } = await pg.query<WinningDraftExample>(
      `SELECT d.step, d.subject, d.body
       FROM outreach_drafts d JOIN outreach_leads l ON l.id = d.lead_id
       WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid
         AND d.status = 'sent' AND l.status = 'replied'
       ORDER BY l.is_hot DESC, COALESCE(l.last_reply_at, l.updated_at) DESC
       LIMIT $3`,
      [accountId, workspaceId, safeLimit],
    );
    return rows.map((row) => ({
      step: Number(row.step) || 1,
      subject: String(row.subject ?? '').trim().slice(0, 200),
      body: String(row.body ?? '').trim().slice(0, 450),
    }));
  } catch {
    return [];
  }
}

async function aiQualifyAndDraft(
  pg: Db,
  ctx: ProcessLeadContext,
  lead: LeadResearchInput,
  research: OutreachResearch | null,
): Promise<QualificationDraft | null> {
  const apiKey = ctx.apiKey?.trim();
  if (!apiKey || !ctx.aiAllowed) return null;
  const startedAt = Date.now();
  const model = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
  const voicePrompt = buildBrandVoicePrompt(ctx.brandVoice);
  const playbookPrompt = buildGrowthPlaybookPrompt(ctx.playbook);
  const examples = await getWinningExamples(pg, ctx.accountId, ctx.workspaceId);
  const sender = ctx.senderName?.trim() || (typeof ctx.brandVoice?.businessName === 'string' ? ctx.brandVoice.businessName : 'our team');
  const leadContext = {
    company: lead.company_name,
    domain: lead.domain,
    website: lead.website_url,
    contactName: lead.contact_name || research?.decisionMakers?.[0]?.name || null,
    contactTitle: lead.contact_title || research?.decisionMakers?.[0]?.title || null,
    contactEmail: lead.contact_email,
    location: lead.location,
    industry: lead.industry,
  };
  // Keep the prompt bounded: only a condensed excerpt + headings reach the
  // model (research fetching itself is local and consumes 0 tokens).
  const researchContext = research ? {
    website: research.url ?? lead.website_url,
    title: research.title,
    description: research.description,
    headings: (research.headings ?? []).slice(0, 8),
    textExcerpt: (research.textExcerpt ?? '').slice(0, 1800),
    publicEmails: (research.emails ?? []).slice(0, 5),
  } : null;
  const learningBlock = examples.length
    ? `\nThis workspace's replies — style references from prospects who replied (mirror structure/tone only; never copy names or claims):\n${JSON.stringify(examples, null, 2)}\n`
    : '';
  const userPrompt = `Research these two sections and produce a JSON object only.

Outreach sender: ${sender}
${voicePrompt ? `${voicePrompt}\n` : ''}${playbookPrompt ? `${playbookPrompt}\n` : ''}${learningBlock}
Prospect:
${JSON.stringify(leadContext, null, 2)}

Public website research:
${JSON.stringify(researchContext, null, 2)}

Return JSON with this exact shape:
{
  "score": 0-100 fit score,
  "summary": "one concise sentence describing the prospect",
  "reasons": ["3-4 short, concrete reasons the agent picked/qualified this lead; cite website evidence when available"],
  "industry": "industry or null",
  "location": "city/country or null",
  "drafts": [
    { "step": 1, "subject": "initial email subject", "body": "initial email body" },
    { "step": 2, "subject": "follow-up 1 subject", "body": "short follow-up 1 body" },
    { "step": 3, "subject": "follow-up 2 subject", "body": "short final follow-up body, includes a polite opt-out" }
  ]
}

Rules:
- Be truthful: only use facts in the prospect/research context or the workspace playbook; never invent clients, results, metrics, or prices.
- Follow the workspace playbook's ideal customer, offer, proof points, tone, CTA, language and banned claims (never use a banned phrase).
- Emails should be concise (under ~180 words each), human, specific, and ready for a human to approve/edit.
- Write like a busy person typing a short note. Plain words, contractions, varied sentence lengths. No em dashes (—) or en dashes (–). No AI clichés (leverage, utilize, delve, seamless, robust, vibrant, unlock, elevate, "I hope this email finds you well", "in today's fast-paced world", "not just X but Y"). No bullets or markdown.
- Address the contact by first name when available.
- Email 1 must not be vague. Use at least one concrete detail you actually learned from the website research (name the page, heading, offer, service or line you saw) and explain the specific business problem that suggests you can help solve. Then preview what you would cover on a call: what you would walk through, a useful idea for their business, and setup/timing questions.
- Never write filler like "I came across your website and loved it" or generic claims that could fit any company.
- If a scheduling link would help, include the literal placeholder {{booking_link}}. It is replaced with the sender's booking link when sent; do not invent URLs.
- Follow-ups should be shorter reminders; follow-up 2 must include a polite opt-out line.
- No markdown, no placeholders like [Name] (only {{booking_link}} is allowed).`;

  try {
    const aiRes = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature: 0.4,
        max_tokens: 1400,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'You are an outbound sales research assistant. Return valid JSON only.' },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(45_000),
    });
    const json = (await aiRes.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string } }>; usage?: Record<string, unknown> };
    const raw = json.choices?.[0]?.message?.content ?? '';
    const parsed = aiRes.ok ? parseAiOutreach(raw) : null;
    await recordAiUsage(pg as unknown as Pool, {
      accountId: ctx.accountId, workspaceId: ctx.workspaceId, userId: ctx.userId,
      feature: 'outreach_agent', mode: aiRes.ok && parsed ? 'token' : 'error',
      provider: 'openai', model, ...usageFromOpenAi(json),
      creditsUsed: aiRes.ok && parsed ? 1 : 0, success: Boolean(aiRes.ok && parsed),
      error: aiRes.ok && parsed ? null : `HTTP ${aiRes.status} or invalid JSON`,
      latencyMs: Date.now() - startedAt,
      metadata: { source: 'ai', company: lead.company_name, playbook: Boolean(playbookPrompt), examples: examples.length },
    }).catch(() => undefined);
    if (!parsed) return null;
    const base = heuristicQualification(lead, research, ctx.brandVoice, ctx.senderName, ctx.playbook);
    const drafts = [...base.drafts];
    for (const d of parsed.drafts ?? []) {
      const idx = drafts.findIndex((x) => x.step === d.step);
      if (idx >= 0) drafts[idx] = d;
    }
    return {
      score: parsed.score ?? base.score,
      summary: parsed.summary || base.summary,
      reasons: cleanReasons(parsed.reasons, base.reasons),
      industry: parsed.industry || base.industry,
      location: parsed.location || base.location,
      contactEmail: base.contactEmail,
      drafts,
      source: 'ai',
    };
  } catch (err) {
    logger.warn({ err, company: lead.company_name }, 'Outreach AI qualification failed; using heuristic fallback');
    await recordAiUsage(pg as unknown as Pool, {
      accountId: ctx.accountId, workspaceId: ctx.workspaceId, userId: ctx.userId,
      feature: 'outreach_agent', mode: 'error', provider: 'openai', model,
      creditsUsed: 0, success: false, error: err instanceof Error ? err.message.slice(0, 400) : 'AI request failed',
      latencyMs: Date.now() - startedAt, metadata: { source: 'ai-failed', company: lead.company_name, playbook: Boolean(playbookPrompt), examples: examples.length },
    }).catch(() => undefined);
    return null;
  }
}

async function linkLeadToContact(
  pg: Db,
  lead: OutreachLeadRow,
  ctx: ProcessLeadContext,
  leadSource: string,
): Promise<string | null> {
  try {
    const email = lead.contact_email?.trim().toLowerCase() || null;
    let contactId: string | null = lead.contact_id;
    if (!contactId && email) {
      const found = await pg.query<{ id: string }>(
        `SELECT id FROM contacts
         WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid AND lower(email) = $3
         LIMIT 1`,
        [ctx.accountId, ctx.workspaceId, email],
      );
      contactId = found.rows[0]?.id ?? null;
    }
    const attrs = JSON.stringify({
      company: lead.company_name,
      title: lead.contact_title,
      website: lead.website_url,
      location: lead.location,
      growthAgent: true,
    });
    if (contactId) {
      await pg.query(
        `UPDATE contacts SET
           lifecycle_stage = CASE WHEN lifecycle_stage IS NULL OR lifecycle_stage = '' THEN 'lead' ELSE lifecycle_stage END,
           lead_source = COALESCE(lead_source, $3),
           owner_id = COALESCE(owner_id, $4::uuid),
           additional_attributes = COALESCE(additional_attributes, '{}'::jsonb) || $5::jsonb,
           updated_at = NOW()
         WHERE id = $1::uuid AND account_id = $2`,
        [contactId, ctx.accountId, leadSource, lead.created_by ?? ctx.userId, attrs],
      );
      return contactId;
    }
    const created = await pg.query<{ id: string }>(
      `INSERT INTO contacts (account_id, workspace_id, name, email, lifecycle_stage, lead_source, owner_id, additional_attributes)
       VALUES ($1, $2, $3, $4, 'lead', $5, $6::uuid, $7::jsonb) RETURNING id`,
      [ctx.accountId, ctx.workspaceId, (lead.contact_name || lead.company_name || lead.contact_email || 'Prospect').slice(0, 255), email, leadSource.slice(0, 120), lead.created_by ?? ctx.userId, attrs],
    );
    return created.rows[0]?.id ?? null;
  } catch (err) {
    logger.warn({ err, leadId: lead.id }, 'Outreach contact linking failed');
    return null;
  }
}

export async function processOutreachLead(
  pg: Db,
  leadId: string,
  ctx: ProcessLeadContext,
): Promise<{ lead: OutreachLeadRow; drafts: OutreachDraftRow[]; research: OutreachResearch | null; qualification: QualificationDraft } | null> {
  const res = await pg.query<OutreachLeadRow>(
    `SELECT l.*, c.name AS campaign_name, c.channel_id AS campaign_channel_id,
            c.ab_test_enabled, c.ab_subject_b, c.ab_split_percent
     FROM outreach_leads l JOIN outreach_campaigns c ON c.id = l.campaign_id
     WHERE l.id = $1 AND l.account_id = $2 AND l.workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [leadId, ctx.accountId, ctx.workspaceId],
  );
  const lead = res.rows[0];
  if (!lead) return null;
  if (lead.bounce_paused_at) {
    throw new OutreachError(409, 'OUTREACH_LEAD_PAUSED', 'Sequence paused after repeated soft bounces. Update the email address to reset the mailbox check before re-running research.');
  }
  if (['approved', 'contacted', 'replied', 'unsubscribed', 'bounced'].includes(lead.status)) {
    throw new OutreachError(409, 'OUTREACH_LEAD_LOCKED', 'This lead is already approved, contacted, replied, unsubscribed or bounced — review it instead of re-running research.');
  }
  const ab = normalizeCampaignAb(lead as unknown as Record<string, unknown>);
  const abEnabled = ab.enabled && Boolean(ab.subjectB);
  const abVariant: 'A' | 'B' | null = abEnabled
    ? (ab.winner ?? (lead.ab_variant === 'A' || lead.ab_variant === 'B' ? lead.ab_variant : assignAbVariant(lead.id, ab.splitPercent)))
    : null;

  const targetUrl = lead.website_url || (lead.domain ? websiteUrlFromInput(lead.domain) : null);
  let research: OutreachResearch | null = null;
  let researchError: string | null = null;
  if (targetUrl) {
    try {
      const crawled = await crawlWebsite(targetUrl);
      research = crawled.research;
      const foundEmail = !lead.contact_email ? (crawled.extract.emails[0] ?? null) : null;
      if (foundEmail) lead.contact_email = foundEmail;
    } catch (err) {
      researchError = err instanceof Error ? err.message : 'Website research failed';
      research = {
        ...(lead.website_url ? { url: lead.website_url } : {}),
        domain: lead.domain,
        fetchedAt: new Date().toISOString(),
        error: researchError,
      };
    }
  } else {
    researchError = 'No website/domain supplied';
    research = { domain: lead.domain, fetchedAt: new Date().toISOString(), error: researchError };
  }

  const leadDecisionMaker = research?.decisionMakers?.[0] ?? null;
  const input: LeadResearchInput = {
    company_name: lead.company_name,
    domain: lead.domain,
    website_url: lead.website_url,
    contact_name: lead.contact_name || leadDecisionMaker?.name || null,
    contact_title: lead.contact_title || leadDecisionMaker?.title || null,
    contact_email: lead.contact_email,
    location: lead.location,
    industry: lead.industry,
  };
  let qualification = await aiQualifyAndDraft(pg, ctx, input, research);
  if (!qualification) {
    qualification = heuristicQualification(input, research, ctx.brandVoice, ctx.senderName, ctx.playbook);
    await recordAiUsage(pg as unknown as Pool, {
      accountId: ctx.accountId, workspaceId: ctx.workspaceId, userId: ctx.userId,
      feature: 'outreach_agent', mode: ctx.apiKey && ctx.aiAllowed ? 'fallback' : 'rules', provider: 'heuristic',
      creditsUsed: 0, success: true, latencyMs: 0,
      metadata: {
        source: qualification.source, company: lead.company_name,
        playbook: Boolean(buildGrowthPlaybookPrompt(ctx.playbook)),
        ...(researchError ? { researchError } : {}),
      },
    }).catch(() => undefined);
  }

  const finalEmail = (lead.contact_email || qualification.contactEmail || research?.emails?.[0] || '').trim().toLowerCase() || null;
  const threshold = Math.max(0, Math.min(100, Number(ctx.playbook?.qualifyThreshold ?? 35) || 35));
  const status = qualification.score >= threshold ? 'qualified' : 'rejected';
  const industry = lead.industry || qualification.industry || null;
  const location = lead.location || qualification.location || null;
  const updated = await pg.query<OutreachLeadRow>(
    `UPDATE outreach_leads SET
       contact_email = COALESCE($2, contact_email),
       industry = COALESCE($3, industry),
       location = COALESCE($4, location),
       status = $5,
       score = $6,
       fit_reasons = $7::jsonb,
       research = $8::jsonb,
       research_error = $9,
       email_status = NULL, email_verified_at = NULL, email_status_note = NULL,
       owner_id = COALESCE(owner_id, $12::uuid),
       last_activity_at = NOW(),
       updated_at = NOW()
     WHERE id = $1 AND account_id = $10 AND workspace_id IS NOT DISTINCT FROM $11::uuid
     RETURNING *`,
    [
      lead.id, finalEmail, industry, location, status, Math.round(qualification.score),
      JSON.stringify(qualification.reasons.slice(0, 5) ?? []),
      JSON.stringify({
        ...(research ?? {}),
        ...(qualification.summary ? { summary: qualification.summary } : {}),
        qualificationSource: qualification.source,
        qualifyThreshold: threshold,
        ...(qualification.scoreBreakdown ? { scoreBreakdown: qualification.scoreBreakdown } : {}),
      }),
      researchError,
      ctx.accountId, ctx.workspaceId,
      ctx.userId,
    ],
  );
  const updatedLead = updated.rows[0] ?? { ...lead, status, score: Math.round(qualification.score), contact_email: finalEmail, research: research ?? {}, fit_reasons: qualification.reasons };

  if (abVariant && updatedLead.ab_variant !== abVariant) {
    await pg.query('UPDATE outreach_leads SET ab_variant = $2 WHERE id = $1 AND account_id = $3', [updatedLead.id, abVariant, ctx.accountId]).catch(() => undefined);
    updatedLead.ab_variant = abVariant;
  }
  const contactId = await linkLeadToContact(pg, updatedLead, ctx, `Growth agent · ${updatedLead.campaign_name ?? 'Outreach'}`);
  if (contactId && contactId !== updatedLead.contact_id) {
    await pg.query('UPDATE outreach_leads SET contact_id = $2::uuid WHERE id = $1', [updatedLead.id, contactId]).catch(() => undefined);
    updatedLead.contact_id = contactId;
  }

  const drafts: OutreachDraftRow[] = [];
  for (const d of qualification.drafts.slice(0, 3)) {
    const baseSubject = d.subject.slice(0, 250);
    const baseBody = d.body.slice(0, 12000);
    const useB = abEnabled && abVariant === 'B';
    const subject = useB && d.step === 1 && ab.subjectB
      ? ab.subjectB.slice(0, 250)
      : useB && d.step === 2 && ab.followupSubjectB
        ? ab.followupSubjectB.slice(0, 250)
        : useB && d.step === 3 && ab.followup2SubjectB
          ? ab.followup2SubjectB.slice(0, 250)
          : baseSubject;
    const bodyTemplate = useB && d.step === 1 && ab.bodyB
      ? ab.bodyB
      : useB && d.step === 2 && ab.followupBodyB
        ? ab.followupBodyB
        : useB && d.step === 3 && ab.followup2BodyB
          ? ab.followup2BodyB
          : null;
    const body = bodyTemplate
      ? renderCampaignAbBody(bodyTemplate, { lead: updatedLead, research, playbook: ctx.playbook, brandVoice: ctx.brandVoice, senderName: ctx.senderName })
      : baseBody;
    const up = await pg.query<OutreachDraftRow>(
      `INSERT INTO outreach_drafts (lead_id, step, kind, subject, body, status, ab_subject_a)
       VALUES ($1, $2, $3, $4, $5, 'draft', $6)
       ON CONFLICT (lead_id, step) DO UPDATE SET
         kind = EXCLUDED.kind, subject = EXCLUDED.subject, body = EXCLUDED.body,
         ab_subject_a = CASE WHEN EXCLUDED.step = 1 THEN EXCLUDED.ab_subject_a ELSE outreach_drafts.ab_subject_a END,
         status = 'draft', approved_at = NULL, updated_at = NOW()
       RETURNING *`,
      [updatedLead.id, d.step, d.kind, subject, body, d.step === 1 ? baseSubject : null],
    );
    if (up.rows[0]) drafts.push(up.rows[0]);
  }

  await pg.query(
    `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, actor_user_id, type, detail, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [
      ctx.accountId, ctx.workspaceId, lead.campaign_id, lead.id, ctx.userId,
      status === 'qualified' ? 'lead.qualified' : 'lead.rejected',
      status === 'qualified'
        ? `Qualified ${updatedLead.company_name} · score ${Math.round(qualification.score)} · ${qualification.reasons[0] ?? ''}`.slice(0, 500)
        : `Not a fit: ${updatedLead.company_name} · score ${Math.round(qualification.score)}`,
      JSON.stringify({ score: Math.round(qualification.score), source: qualification.source, researchError: researchError ?? null }),
    ],
  ).catch(() => undefined);

  return { lead: updatedLead, drafts, research, qualification };
}

function isEmailChannelUsable(channel: { platform?: string; is_active?: boolean; connection_status?: string | null }): boolean {
  return channel.platform === 'email' && channel.is_active !== false && (channel.connection_status ?? 'connected') !== 'unauthorized';
}

// High-signal abuse/scam phrases that are hard-blocked at send time. Teams
// can add their own banned claims in the Growth playbook as well.
const SCAM_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: 'get rich quick', re: /get[\s-]+rich[\s-]+quick/i },
  { label: 'guaranteed returns/profit', re: /guaranteed\s+(?:returns?|profits?|income|results?)/i },
  { label: 'risk-free investment', re: /risk[\s-]*free\s+(?:investment|returns?|profit)/i },
  { label: 'wire transfer', re: /wire\s+transfer/i },
  { label: 'gift cards', re: /gift\s*cards?/i },
  { label: 'seed phrase', re: /seed\s+phrase/i },
  { label: 'social security number', re: /\b(?:ssn|social security number)\b/i },
  { label: 'lottery/inheritance', re: /\b(?:lottery|inheritance)\b/i },
  { label: 'crypto investment/doubling', re: /crypto(?:currency)?\s+(?:investment|doubling)/i },
  // Regional West-African / Nigerian advance-fee, "419" and ritual-money patterns.
  { label: 'next of kin / estate claim', re: /\bnext[\s-]+of[\s-]+kin\b|\b(?:estate|inheritance)\s+(?:funds?|claim|transfer)\b/i },
  { label: 'advance-fee / 419 scam', re: /\badvance[\s-]+(?:payment|fee)\b|\b419[\s-]+(?:deal|business|transaction|scam|letter|contract)\b|\bnigerian\s+prince\b/i },
  { label: 'BVN / NIN request', re: /\b(?:send|share|provide|submit|confirm|verify|release|need|needs|required?|supply|forward)\b[^.\n]{0,45}\b(?:bvn|bank verification number|nin|national identification number)\b|\b(?:bvn|bank verification number|nin|national identification number)\b[^.\n]{0,45}\b(?:to\s+(?:release|verify|confirm|receive)|for\s+(?:verification|release|payment))\b/i },
  { label: 'CBN / EFCC / NNPC payment or contract', re: /\b(?:cbn|central bank of nigeria|efcc|nnpc|firs)\b[^.\n]{0,60}\b(?:contract|payment|refund|clearance|allocation|transfer|approved?|funds?)\b/i },
  { label: 'oil bloc / government contract allocation', re: /\b(?:oil|crude)\s+(?:bloc|block)\s+(?:allocation|contract)\b|\b(?:nnpc|government)\s+contract\s+(?:award|allocation)\b/i },
  { label: 'customs clearance / upfront fee', re: /\bcustoms\s+clearance\s+fee\b|\b(?:pay|send|transfer)\b[^.\n]{0,30}\b(?:processing|clearance|activation|customs)\s+fee\b/i },
  { label: 'money ritual / juju money', re: /\b(?:money|wealth|quick)\s+(?:ritual|spell|juju|charm)\b|\b(?:juju|ritual|spiritual)\s+money\b/i },
  { label: 'money/dollar doubling', re: /\b(?:money|dollar|cash)\s+doubling\b/i },
  { label: 'Ponzi / MMM scheme', re: /\bponzi\b|\bmmm\s+(?:scheme|investment|platform)\b/i },
  { label: 'bullion van', re: /\bbullion\s+van\b/i },
  { label: 'diplomatic consignment / trunk box', re: /\b(?:diplomatic\s+consignment|consignment\s+box|trunk\s+box)\b/i },
];

/** Return a human-readable disallowed claim reason, or null when clean. */
export function findDisallowedClaim(
  subject: string,
  body: string,
  playbook?: GrowthPlaybook | null,
): string | null {
  const text = `${subject}\n${body}`.toLowerCase();
  for (const claim of splitPlaybookList(playbook?.bannedClaims, 20)) {
    if (text.includes(claim.toLowerCase())) return `playbook banned phrase “${claim}”`;
  }
  for (const pattern of SCAM_PATTERNS) {
    if (pattern.re.test(text)) return pattern.label;
  }
  return null;
}

const OPT_OUT_RE = /\b(unsubscribe|opt[\s-]?out|not interested|do not (?:contact|email)|stop emailing|remove me)\b|\breply\s+["'“]?unsubscribe/i;

/**
 * Append a plain-text opt-out footer when the draft doesn't already contain a
 * clear opt-out. The approved draft row keeps the human copy; the actual sent
 * message gets this compliance footer (and a List-Unsubscribe header when the
 * mailbox address is known).
 */
export function appendComplianceFooter(body: string): string {
  const clean = String(body ?? '').trim();
  if (OPT_OUT_RE.test(clean)) return clean;
  return `${clean}\n\n--\nThis one-to-one note was sent from a connected mailbox. If it isn't relevant, reply "unsubscribe" and no further emails will be sent.`;
}

const BOOKING_PLACEHOLDER_RE = /\{\{\s*booking_link\s*\}\}/gi;

async function resolveBookingLinkPlaceholders(
  pg: Db,
  opts: { accountId: string; workspaceId: string | null; userId: string },
  subject: string,
  body: string,
): Promise<{ subject: string; body: string }> {
  if (!BOOKING_PLACEHOLDER_RE.test(subject) && !BOOKING_PLACEHOLDER_RE.test(body)) {
    return { subject, body };
  }
  try {
    const link = await ensureBookingLink(pg, opts);
    const domain = (process.env.APP_DOMAIN || 'app.convocx.com').trim();
    const base = /^https?:\/\//i.test(domain) ? domain : `https://${domain}`;
    const url = `${base.replace(/\/$/, '')}/#/book/${link.token}`;
    return {
      subject: subject.replace(BOOKING_PLACEHOLDER_RE, url),
      body: body.replace(BOOKING_PLACEHOLDER_RE, url),
    };
  } catch (err) {
    logger.warn({ err }, 'Booking link placeholder resolution failed');
    return { subject, body };
  }
}

/** Send the next approved draft (Email 1 or follow-up) via a connected mailbox. */
export async function sendOutreachDraft(
  pg: Db,
  opts: {
    accountId: string;
    workspaceId: string | null;
    userId: string;
    leadId: string;
    draftId?: string | null;
    channelId?: string | null;
  },
): Promise<{ lead: OutreachLeadRow; draft: OutreachDraftRow; conversationId: string; providerMessageId: string }> {
  const leadRes = await pg.query<OutreachLeadRow & { campaign_channel_id: string | null; campaign_name: string }>(
    `SELECT l.*, c.channel_id AS campaign_channel_id, c.name AS campaign_name
     FROM outreach_leads l JOIN outreach_campaigns c ON c.id = l.campaign_id
     WHERE l.id = $1 AND l.account_id = $2 AND l.workspace_id IS NOT DISTINCT FROM $3::uuid LIMIT 1`,
    [opts.leadId, opts.accountId, opts.workspaceId],
  );
  const lead = leadRes.rows[0];
  if (!lead) throw new OutreachError(404, 'OUTREACH_LEAD_NOT_FOUND', 'Lead not found');
  const playbook = await loadGrowthPlaybook(pg, opts.workspaceId);
  if (lead.bounce_paused_at) {
    throw new OutreachError(409, 'OUTREACH_LEAD_PAUSED', 'This lead is paused after 3 soft bounces in 14 days. Update the email address to reset the mailbox check, then approve/research again.');
  }
  if (lead.status === 'replied' || lead.status === 'unsubscribed' || lead.status === 'bounced') {
    throw new OutreachError(409, 'OUTREACH_LEAD_CLOSED', lead.status === 'replied'
      ? 'This lead already replied — continue the conversation in Inbox.'
      : lead.status === 'bounced'
        ? 'This lead hard bounced — update the email address and remove the suppression before contacting them again.'
        : 'This lead is unsubscribed — no further sequence emails can be sent.');
  }
  if (lead.status === 'rejected') throw new OutreachError(409, 'OUTREACH_LEAD_REJECTED', 'This lead was rejected by the agent.');
  if (!['approved', 'contacted'].includes(lead.status)) {
    throw new OutreachError(409, 'OUTREACH_NOT_APPROVED', 'Approve this lead before sending its sequence.');
  }
  const email = lead.contact_email?.trim().toLowerCase();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new OutreachError(422, 'OUTREACH_EMAIL_MISSING', 'Add a valid contact email before sending.');
  }
  const leadWithStatus = lead as OutreachLeadRow & { email_status?: string | null; email_verified_at?: string | null; email_status_note?: string | null };
  if (leadWithStatus.email_status === 'invalid') {
    throw new OutreachError(422, 'OUTREACH_EMAIL_INVALID', leadWithStatus.email_status_note || 'This email failed verification. Update it or verify again before sending.');
  }
  if (leadWithStatus.email_status !== 'valid' && leadWithStatus.email_status !== 'role_based') {
    const verification = await verifyEmailAddress(email);
    await pg.query(
      `UPDATE outreach_leads SET email_status = $2, email_verified_at = NOW(), email_status_note = $3
       WHERE id = $1::uuid AND account_id = $4`,
      [lead.id, verification.status, verification.reason],
    ).catch(() => undefined);
    if (verification.status === 'invalid') {
      throw new OutreachError(422, 'OUTREACH_EMAIL_INVALID', verification.reason);
    }
    leadWithStatus.email_status = verification.status;
    leadWithStatus.email_status_note = verification.reason;
  }
  const domain = lead.domain || domainFromEmail(email);
  if (await isSuppressed(pg, { accountId: opts.accountId, workspaceId: opts.workspaceId, email, domain })) {
    throw new OutreachError(422, 'OUTREACH_SUPPRESSED', 'This contact is on the do-not-contact/suppression list. Remove the suppression only if you have a legitimate reason to contact them again.');
  }

  const draftRes = opts.draftId
    ? await pg.query<OutreachDraftRow>(
      `SELECT * FROM outreach_drafts WHERE id = $1 AND lead_id = $2 AND status = 'approved' LIMIT 1`,
      [opts.draftId, lead.id],
    )
    : await pg.query<OutreachDraftRow>(
      `SELECT * FROM outreach_drafts WHERE lead_id = $1 AND status = 'approved' ORDER BY step ASC LIMIT 1`,
      [lead.id],
    );
  let draft = draftRes.rows[0];
  if (!draft && opts.draftId) {
    const any = await pg.query<OutreachDraftRow>('SELECT * FROM outreach_drafts WHERE id = $1 AND lead_id = $2 LIMIT 1', [opts.draftId, lead.id]);
    if (!any.rows[0]) throw new OutreachError(404, 'OUTREACH_DRAFT_NOT_FOUND', 'Draft not found');
    if (any.rows[0].status === 'sent') throw new OutreachError(409, 'OUTREACH_DRAFT_SENT', 'This draft was already sent.');
    if (any.rows[0].status === 'draft') throw new OutreachError(409, 'OUTREACH_NOT_APPROVED', 'Approve this draft before sending.');
    throw new OutreachError(409, 'OUTREACH_DRAFT_NOT_SENDABLE', 'This draft cannot be sent.');
  }
  if (!draft) {
    const remaining = await pg.query<{ count: number; drafts: number }>(
      `SELECT COUNT(*) FILTER (WHERE status = 'approved')::int AS approved,
              COUNT(*) FILTER (WHERE status = 'draft')::int AS drafts
       FROM outreach_drafts WHERE lead_id = $1`,
      [lead.id],
    );
    if ((remaining.rows[0]?.drafts ?? 0) > 0) {
      throw new OutreachError(409, 'OUTREACH_NOT_APPROVED', 'Approve the remaining drafts before sending.');
    }
    throw new OutreachError(409, 'OUTREACH_SEQUENCE_COMPLETE', 'All three sequence emails have already been sent.');
  }

  // Content safety + deliverability guardrails run right before any spend.
  const resolvedDraft = await resolveBookingLinkPlaceholders(pg, {
    accountId: opts.accountId, workspaceId: opts.workspaceId, userId: opts.userId,
  }, draft.subject, draft.body);
  const violation = findDisallowedClaim(resolvedDraft.subject, resolvedDraft.body, playbook);
  if (violation) {
    throw new OutreachError(
      422,
      'OUTREACH_BANNED_CLAIM',
      `This draft contains a blocked phrase (${violation}). Edit the draft before sending.`,
    );
  }
  const sentWindow = await pg.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count
     FROM outreach_drafts d JOIN outreach_leads l ON l.id = d.lead_id
     WHERE l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid
       AND d.status = 'sent' AND d.sent_at >= NOW() - INTERVAL '24 hours'`,
    [opts.accountId, opts.workspaceId],
  );
  const sentLast24h = Number(sentWindow.rows[0]?.count ?? 0);
  if (sentLast24h >= playbook.dailySendLimit) {
    throw new OutreachError(
      429,
      'OUTREACH_DAILY_CAP',
      `Daily send cap of ${playbook.dailySendLimit} emails reached for this workspace. Raise the cap in the Growth playbook or try again later.`,
    );
  }

  type ChannelRow = {
    id: string; name: string; platform: string; credentials: Record<string, unknown>;
    account_id: string; workspace_id: string | null; is_active: boolean; connection_status: string | null;
  };
  let convo: { id: string; external_id: string | null; subject: string | null; channel_id?: string | null } | null = null;
  if (lead.conversation_id) {
    const c = await pg.query<{ id: string; external_id: string | null; subject: string | null; channel_id: string | null }>(
      'SELECT id, external_id, subject, channel_id FROM conversations WHERE id = $1 AND account_id = $2 LIMIT 1',
      [lead.conversation_id, opts.accountId],
    );
    convo = c.rows[0] ?? null;
  }

  const explicitChannel = opts.channelId || null;
  let channel: ChannelRow | null = null;
  if (explicitChannel) {
    const channelRes = await pg.query<ChannelRow>(
      `SELECT id, name, platform, credentials, account_id, workspace_id, is_active, connection_status
       FROM channels
       WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
         AND platform = 'email' AND is_active = true AND COALESCE(connection_status, 'connected') <> 'unauthorized'
         AND id = $3::uuid
       LIMIT 1`,
      [opts.accountId, opts.workspaceId, explicitChannel],
    );
    channel = channelRes.rows[0] ?? null;
  } else {
    const rotationRes = await pg.query<MailboxRotationRow & ChannelRow>(
      `SELECT ch.id, ch.name, ch.platform, ch.credentials, ch.account_id, ch.workspace_id, ch.is_active, ch.connection_status,
              m.warmup_enabled, m.warmup_started_at, m.warmup_start_limit, m.warmup_step, m.warmup_max,
              COALESCE(sent.cnt, 0)::int AS sent_last_24h, sent.last_sent_at
       FROM outreach_campaign_mailboxes m
       JOIN channels ch ON ch.id = m.channel_id
       LEFT JOIN LATERAL (
         SELECT COUNT(*) FILTER (WHERE d.status = 'sent' AND d.sent_at >= NOW() - INTERVAL '24 hours')::int AS cnt,
                MAX(d.sent_at) AS last_sent_at
         FROM outreach_drafts d
         JOIN outreach_leads l ON l.id = d.lead_id
         WHERE d.channel_id = ch.id AND l.campaign_id = m.campaign_id
           AND l.account_id = $1 AND l.workspace_id IS NOT DISTINCT FROM $2::uuid
       ) sent ON TRUE
       WHERE m.campaign_id = $3 AND m.account_id = $1
         AND m.workspace_id IS NOT DISTINCT FROM $2::uuid
         AND m.enabled = TRUE
         AND ch.account_id = $1 AND ch.workspace_id IS NOT DISTINCT FROM $2::uuid
         AND ch.platform = 'email' AND ch.is_active = TRUE
         AND COALESCE(ch.connection_status, 'connected') <> 'unauthorized'
       ORDER BY ch.created_at ASC`,
      [opts.accountId, opts.workspaceId, lead.campaign_id],
    );
    const rotationRows = rotationRes.rows.filter((row) => isEmailChannelUsable(row));
    if (rotationRows.length > 0) {
      if (convo?.channel_id) {
        // Follow-ups stay in the originating thread/mailbox.
        const threadRow = rotationRows.find((row) => row.channel_id === convo!.channel_id);
        if (threadRow) {
          const cap = effectiveWarmupCap(threadRow);
          if (cap !== null && Number(threadRow.sent_last_24h ?? 0) >= cap) {
            throw new OutreachError(429, 'OUTREACH_MAILBOX_WARMUP_CAP', `The mailbox for this thread reached its warm-up daily cap (${cap}). Try again later or raise its warm-up limit.`);
          }
          channel = threadRow;
        } else {
          const threadRes = await pg.query<ChannelRow>(
            `SELECT id, name, platform, credentials, account_id, workspace_id, is_active, connection_status
             FROM channels
             WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
               AND platform = 'email' AND is_active = true AND COALESCE(connection_status, 'connected') <> 'unauthorized'
               AND id = $3::uuid LIMIT 1`,
            [opts.accountId, opts.workspaceId, convo.channel_id],
          );
          channel = threadRes.rows[0] ?? null;
        }
      }
      if (!channel) {
        const selected = selectRotationCandidate(rotationRows);
        if (!selected) {
          const caps = rotationRows.map((row) => effectiveWarmupCap(row)).filter((n): n is number => n !== null);
          throw new OutreachError(429, 'OUTREACH_MAILBOX_WARMUP_CAP', caps.length > 0
            ? `All campaign mailboxes reached their warm-up daily cap (${Math.min(...caps)}-${Math.max(...caps)} sends/24h). Add another mailbox or try again later.`
            : 'All campaign mailboxes are temporarily unavailable.');
        }
        channel = selected;
      }
    } else {
      const fallbackPreferred = lead.campaign_channel_id || null;
      const channelRes = await pg.query<ChannelRow>(
        `SELECT id, name, platform, credentials, account_id, workspace_id, is_active, connection_status
         FROM channels
         WHERE account_id = $1 AND workspace_id IS NOT DISTINCT FROM $2::uuid
           AND platform = 'email' AND is_active = true AND COALESCE(connection_status, 'connected') <> 'unauthorized'
           AND ($3::uuid IS NULL OR id = $3::uuid)
         ORDER BY (id = $3::uuid) DESC, created_at ASC
         LIMIT 1`,
        [opts.accountId, opts.workspaceId, fallbackPreferred],
      );
      channel = channelRes.rows[0] ?? null;
    }
  }
  if (!channel || !isEmailChannelUsable(channel)) {
    throw new OutreachError(422, 'OUTREACH_MAILBOX_REQUIRED', 'Connect an active email mailbox in Channels before sending outreach.');
  }

  if (!convo) {
    const inserted = await pg.query<{ id: string; external_id: string | null; subject: string | null }>(
      `INSERT INTO conversations (channel_id, external_id, subject, status, priority, participant_data, account_id, workspace_id, metadata, last_message_at, created_at, updated_at)
       VALUES ($1, NULL, $2, 'open', 'normal', $3::jsonb, $4, $5, $6::jsonb, NOW(), NOW(), NOW())
       RETURNING id, external_id, subject`,
      [
        channel.id, resolvedDraft.subject.slice(0, 500), JSON.stringify({
          name: lead.contact_name || lead.company_name,
          email,
          company: lead.company_name,
        }), opts.accountId, opts.workspaceId,
        JSON.stringify({ outreach: true, outreachLeadId: lead.id, outreachCampaignId: lead.campaign_id }),
      ],
    );
    convo = inserted.rows[0];
  }
  if (!convo) throw new OutreachError(500, 'OUTREACH_CONVERSATION_FAILED', 'Could not create the outreach conversation');

  try {
    const bodyToSend = appendComplianceFooter(resolvedDraft.body);
    let senderEmail: string | null = null;
    try {
      const creds = decryptCredentials(channel.credentials) as Record<string, unknown>;
      const candidate = typeof creds.email === 'string' ? creds.email.trim() : '';
      if (candidate && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(candidate)) senderEmail = candidate;
    } catch { /* footer still present even without a known mailbox address */ }
    const listUnsubscribe = senderEmail ? `<mailto:${senderEmail}?subject=unsubscribe>` : undefined;
    const senderName = (await resolveUserDisplayName(pg, opts.accountId, lead.owner_id || opts.userId)) || undefined;
    const sent = await sendEmailReply(
      pg,
      {
        id: channel.id, name: channel.name, credentials: channel.credentials,
        account_id: opts.accountId, workspace_id: opts.workspaceId, created_by: null,
      },
      { id: convo.id, external_id: convo.external_id, subject: convo.subject ?? resolvedDraft.subject },
      { to: email, body: bodyToSend, subject: resolvedDraft.subject, listUnsubscribe, senderName },
    );

    let externalId = convo.external_id;
    try {
      const creds = decryptCredentials(channel.credentials) as Record<string, unknown>;
      const isGmail = typeof creds.refreshToken === 'string' && creds.refreshToken.length > 0;
      externalId = isGmail
        ? (sent.gmailThreadId || convo.external_id)
        : (sent.gmailMessageId ? Buffer.from(sent.gmailMessageId).toString('base64url').slice(0, 120) : convo.external_id);
    } catch {
      externalId = convo.external_id ?? sent.gmailThreadId ?? null;
    }
    await pg.query(
      `UPDATE conversations SET
         external_id = COALESCE(external_id, $2),
         subject = COALESCE(NULLIF(subject, ''), $3),
         participant_data = participant_data || $4::jsonb,
         last_message_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [convo.id, externalId, resolvedDraft.subject.slice(0, 500), JSON.stringify({ name: lead.contact_name || lead.company_name, email, company: lead.company_name })],
    );

    const message = await localSendMessage(pg, convo.id, opts.accountId, opts.workspaceId, { body: bodyToSend, direction: 'outbound' }, opts.userId);
    await pg.query(
      `UPDATE messages SET external_id = $2, delivered_at = NOW(),
         metadata = metadata || $3::jsonb
       WHERE id = $1`,
      [message.id, sent.gmailMessageId, JSON.stringify({ outreachDraftId: draft.id, outreachStep: draft.step, messageId: sent.gmailMessageId, outreach: true })],
    ).catch(() => undefined);

    const draftUp = await pg.query<OutreachDraftRow>(
      `UPDATE outreach_drafts SET status = 'sent', sent_at = NOW(), conversation_id = $2, provider_message_id = $3, channel_id = $4, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [draft.id, convo.id, sent.gmailMessageId, channel.id],
    );
    draft = draftUp.rows[0] ?? draft;
    const leadUp = await pg.query<OutreachLeadRow>(
      `UPDATE outreach_leads SET status = 'contacted', conversation_id = $2, last_activity_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND account_id = $3 RETURNING *`,
      [lead.id, convo.id, opts.accountId],
    );
    const updatedLead = leadUp.rows[0] ?? { ...lead, status: 'contacted', conversation_id: convo.id };
    await pg.query(
      `INSERT INTO outreach_activities (account_id, workspace_id, campaign_id, lead_id, actor_user_id, type, detail, metadata)
       VALUES ($1, $2, $3, $4, $5, 'email.sent', $6, $7::jsonb)`,
      [
        opts.accountId, opts.workspaceId, lead.campaign_id, lead.id, opts.userId,
        `Sent Email ${draft.step} to ${email} — ${resolvedDraft.subject}`.slice(0, 500),
        JSON.stringify({ step: draft.step, draftId: draft.id, conversationId: convo.id, providerMessageId: sent.gmailMessageId }),
      ],
    ).catch(() => undefined);
    // Auto-schedule the next approved follow-up when the campaign enables it.
    await autoScheduleNextFollowUp(pg, { lead: updatedLead, draft, userId: opts.userId }).catch(() => null);
    return { lead: updatedLead, draft, conversationId: convo.id, providerMessageId: sent.gmailMessageId };
  } catch (err) {
    if (err instanceof OutreachError) throw err;
    logger.warn({ err, leadId: lead.id, step: draft.step }, 'Outreach email send failed');
    throw new OutreachError(502, 'OUTREACH_SEND_FAILED', err instanceof Error ? err.message : 'Email send failed');
  }
}
