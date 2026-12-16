/**
 * Shared Brand Voice prompt builder.
 *
 * Brand Voice is stored per workspace in workspace_settings key `brandvoice`.
 * Every AI drafting surface (reply suggestions, brand-voice test, website
 * widget AI replies) uses this one serializer so all fields — identity,
 * audience, topics, tone sliders, emoji/hashtag style, words to avoid,
 * preferred CTAs and example responses — shape the model consistently.
 */
export type BrandVoiceConfig = Record<string, unknown>;

const asString = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const asList = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean);
  if (typeof v === 'string' && v.trim()) return [v.trim()];
  return [];
};

/** Example responses (new name) with fallback to legacy examplePosts. */
export function brandVoiceExamples(voice: BrandVoiceConfig | null | undefined): string[] {
  if (!voice) return [];
  return asList(voice.exampleResponses ?? voice.examplePosts);
}

export function buildBrandVoicePrompt(voice: BrandVoiceConfig | null | undefined): string {
  if (!voice || typeof voice !== 'object') return '';
  const bits: string[] = [];
  const businessName = asString(voice.businessName);
  const mission = asString(voice.mission);
  const industry = asString(voice.industry);
  const personality = asString(voice.personality);
  const audience = asList(voice.targetAudience);
  const preferredTopics = asList(voice.preferredTopics);
  const topicsToAvoid = asList(voice.topicsToAvoid);
  const wordsToAvoid = asList(voice.wordsToAvoid);
  const preferredCtas = asList(voice.preferredCtas);
  const emojiUsage = asString(voice.emojiUsage);
  const hashtagStrategy = asString(voice.hashtagStrategy);
  const examples = brandVoiceExamples(voice);
  const formality = voice.toneFormality;
  const playfulness = voice.tonePlayfulness;
  const depth = voice.toneDepth;

  if (businessName) bits.push(`Business: ${businessName}`);
  if (mission) bits.push(`Mission: ${mission}`);
  if (industry) bits.push(`Industry: ${industry}`);
  if (personality) bits.push(`Personality: ${personality}`);
  if (audience.length) bits.push(`Target audience: ${audience.join(', ')}`);
  if (preferredTopics.length) bits.push(`Preferred topics: ${preferredTopics.join(', ')}`);
  if (topicsToAvoid.length) bits.push(`Topics to avoid: ${topicsToAvoid.join(', ')}`);
  if (wordsToAvoid.length) bits.push(`Words/phrases to avoid: ${wordsToAvoid.join(', ')}`);
  if (preferredCtas.length) bits.push(`Preferred CTAs: ${preferredCtas.join(', ')}`);
  if (emojiUsage) bits.push(`Emoji usage: ${emojiUsage}`);
  if (hashtagStrategy) bits.push(`Hashtag strategy: ${hashtagStrategy}`);
  if (formality != null && formality !== '') bits.push(`Formality (0-10): ${String(formality)}`);
  if (playfulness != null && playfulness !== '') bits.push(`Playfulness (0-10): ${String(playfulness)}`);
  if (depth != null && depth !== '') bits.push(`Technical depth (0-10): ${String(depth)}`);
  if (examples.length) {
    bits.push(`Example responses (mirror this voice):\n${examples.slice(0, 5).map((e) => `- ${e}`).join('\n')}`);
  }
  return bits.length > 0 ? `Brand voice guidelines:\n${bits.join('\n')}` : '';
}
