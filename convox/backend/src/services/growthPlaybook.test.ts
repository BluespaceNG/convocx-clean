import { describe, it, expect, vi } from 'vitest';
import {
  DEFAULT_GROWTH_PLAYBOOK,
  normalizeGrowthPlaybook,
  splitPlaybookList,
  buildGrowthPlaybookPrompt,
  humanizeAiCopy,
  loadGrowthPlaybook,
} from './growthPlaybook';

describe('growth playbook', () => {
  it('normalizes bounds and defaults', () => {
    const p = normalizeGrowthPlaybook({
      idealCustomer: '  Dental clinics  ', offer: 'AI receptionist', proofPoints: 'Answer in 30s\nBook more visits',
      tone: 'Warm and concise', cta: 'Reply for a 10-min demo', bannedClaims: 'guaranteed, best in the world',
      language: '', aiMode: 'templates', dailySendLimit: 999,
    });
    expect(p.idealCustomer).toBe('Dental clinics');
    expect(p.language).toBe('English');
    expect(p.aiMode).toBe('templates');
    expect(p.dailySendLimit).toBe(200);
    expect(normalizeGrowthPlaybook({ dailySendLimit: 0 }).dailySendLimit).toBe(1);
    expect(normalizeGrowthPlaybook({ qualifyThreshold: 999 }).qualifyThreshold).toBe(100);
    expect(normalizeGrowthPlaybook(null)).toEqual(DEFAULT_GROWTH_PLAYBOOK);
  });

  it('splits list fields and builds a compact prompt', () => {
    expect(splitPlaybookList('- one\n- two, ONE; three')).toEqual(['one', 'two', 'three']);
    const prompt = buildGrowthPlaybookPrompt({
      idealCustomer: 'Dental groups', offer: 'Front-desk automation', proofPoints: 'Reply in seconds\nFewer missed calls',
      tone: 'Direct', cta: 'Book a 15-minute call', bannedClaims: 'guaranteed results', language: 'English',
      aiMode: 'ai', dailySendLimit: 30, qualifyThreshold: 65,
      firstEmailSubject: '{{company}}: note on {{finding}}', firstEmailBody: 'Hi {{first_name}}, saw {{finding}}.',
    });
    expect(prompt).toContain('Dental groups');
    expect(prompt).toContain('Front-desk automation');
    expect(prompt).toContain('Reply in seconds');
    expect(prompt).toContain('never use');
    expect(prompt).toContain('English');
    expect(prompt).toContain('Never use em dashes');
    expect(prompt).toContain('fit score of 65');
    expect(prompt).toContain('{{company}}: note on {{finding}}');
    expect(prompt).toContain('Hi {{first_name}}, saw {{finding}}.');
    expect(prompt).toContain('AI clichés');
    expect(humanizeAiCopy('Short note — clear next step.')).toBe('Short note, clear next step.');
    expect(humanizeAiCopy('Here is the idea — It saves time.')).toBe('Here is the idea. It saves time.');
  });

  it('loads workspace settings safely with fallbacks', async () => {
    const pg = { query: vi.fn().mockResolvedValueOnce({ rows: [{ value: { offer: 'Book more demos' } }] }) };
    const p = await loadGrowthPlaybook(pg as never, 'ws-1');
    expect(p.offer).toBe('Book more demos');
    expect(p.dailySendLimit).toBe(30);
    const broken = { query: vi.fn().mockRejectedValueOnce(new Error('db down')) };
    expect(await loadGrowthPlaybook(broken as never, 'ws-1')).toEqual(DEFAULT_GROWTH_PLAYBOOK);
    expect(await loadGrowthPlaybook({ query: vi.fn() } as never, null)).toEqual(DEFAULT_GROWTH_PLAYBOOK);
  });
});
