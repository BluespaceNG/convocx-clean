import { describe, it, expect } from 'vitest';
import { buildBrandVoicePrompt, brandVoiceExamples } from './brandVoice';

describe('buildBrandVoicePrompt', () => {
  it('includes identity, tone, topics, CTAs and example responses', () => {
    const prompt = buildBrandVoicePrompt({
      businessName: 'Acme',
      mission: 'Make support delightful',
      industry: 'SaaS',
      personality: 'Warm and concise',
      targetAudience: ['SMB owners', 'Agencies'],
      preferredTopics: ['billing', 'onboarding'],
      topicsToAvoid: ['politics'],
      wordsToAvoid: ['cheap'],
      preferredCtas: ['Reply here'],
      emojiUsage: 'Occasional',
      hashtagStrategy: 'None',
      toneFormality: 4,
      tonePlayfulness: 7,
      toneDepth: 5,
      exampleResponses: ['Happy to help — let me check that for you!'],
    });
    expect(prompt).toContain('Business: Acme');
    expect(prompt).toContain('Target audience: SMB owners, Agencies');
    expect(prompt).toContain('Words/phrases to avoid: cheap');
    expect(prompt).toContain('Preferred CTAs: Reply here');
    expect(prompt).toContain('Example responses (mirror this voice):');
    expect(prompt).toContain('Happy to help — let me check that for you!');
  });

  it('falls back to legacy examplePosts when exampleResponses is absent', () => {
    expect(brandVoiceExamples({ examplePosts: ['Legacy response'] })).toEqual(['Legacy response']);
    expect(buildBrandVoicePrompt({ examplePosts: ['Legacy response'] })).toContain('Legacy response');
  });

  it('returns empty string when no voice fields are set', () => {
    expect(buildBrandVoicePrompt({})).toBe('');
    expect(buildBrandVoicePrompt(null)).toBe('');
  });
});
