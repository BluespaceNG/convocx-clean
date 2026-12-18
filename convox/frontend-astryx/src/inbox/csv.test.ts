import { describe, it, expect } from 'vitest';
import { parseCsv, parseContactsCsv, parseOutreachInput } from './csv';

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

describe('Growth lead input parsing', () => {
  it('accepts one domain/website per line', () => {
    const out = parseOutreachInput('harborphysio.com\nhttps://brightsmile.co\n');
    expect(out).toHaveLength(2);
    expect(out[0].website).toBe('harborphysio.com');
    expect(out[1].website).toBe('https://brightsmile.co');
  });

  it('maps CSV headers for company, domain, contact, email, title, location and industry', () => {
    const out = parseOutreachInput('company,domain,name,email,title,location,industry\nHarbor Physio,harborphysio.com,Maya Chen,maya@harborphysio.com,Owner,Westfield,Physiotherapy\n');
    expect(out).toEqual([{
      company: 'Harbor Physio', website: 'harborphysio.com', name: 'Maya Chen',
      email: 'maya@harborphysio.com', title: 'Owner', location: 'Westfield', industry: 'Physiotherapy',
    }]);
  });

  it('returns no rows for a headerless multi-column CSV without recognized headers', () => {
    expect(parseOutreachInput('a,b,c\nd,e,f')).toEqual([]);
  });
});
