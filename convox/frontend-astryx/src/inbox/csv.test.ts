import { describe, it, expect } from 'vitest';
import { parseCsv, parseContactsCsv } from './csv';

describe('CSV import parsing', () => {
  it('parses quoted fields and normalizes rows', () => {
    const rows = parseCsv('name,email,phone\n"Obi, Ada",ada@example.com,+2348031112233\n');
    expect(rows).toEqual([
      ['name', 'email', 'phone'],
      ['Obi, Ada', 'ada@example.com', '+2348031112233'],
    ]);
  });

  it('maps header columns to contacts and skips empty identities', () => {
    const out = parseContactsCsv('Email,Name,Phone\nada@x.co,Ada,0803\n,NoEmail,\n');
    expect(out).toEqual([{ name: 'Ada', email: 'ada@x.co', phone: '0803' }]);
  });

  it('supports headerless positional rows', () => {
    const out = parseContactsCsv('Tunde,tunde@x.co,0805\n');
    expect(out).toHaveLength(1);
    expect(out[0].email).toBe('tunde@x.co');
  });
});
