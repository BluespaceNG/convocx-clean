import { describe, it, expect } from 'vitest';
import { templateVarCount, buildTemplateComponents, approvedTemplates } from './whatsappTemplates';

const tpl = {
  name: 'order_confirm',
  language: 'en_US',
  status: 'APPROVED',
  components: [
    { type: 'HEADER', format: 'TEXT', text: 'Order update' },
    { type: 'BODY', text: 'Hi {{1}}, your order {{2}} ships today.' },
    { type: 'FOOTER', text: 'Thanks' },
  ],
};

describe('whatsappTemplates helpers', () => {
  it('counts body variables', () => {
    expect(templateVarCount(tpl)).toBe(2);
    expect(templateVarCount({ name: 'x' })).toBe(0);
    expect(templateVarCount(null)).toBe(0);
  });

  it('builds body components in order', () => {
    expect(buildTemplateComponents(tpl, { 1: 'Ada', 2: 'A-100' })).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: 'Ada' }, { type: 'text', text: 'A-100' }] },
    ]);
    expect(buildTemplateComponents({ name: 'x' }, {})).toBeUndefined();
  });

  it('prefers approved templates when any exist', () => {
    const all = [
      { name: 'pending_one', status: 'PENDING' },
      { name: 'approved_one', status: 'APPROVED' },
    ];
    expect(approvedTemplates(all).map((t) => t.name)).toEqual(['approved_one']);
    expect(approvedTemplates([{ name: 'p', status: 'PENDING' }])).toHaveLength(1);
  });
});
