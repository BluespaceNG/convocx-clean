import { describe, it, expect } from 'vitest';
import { csvEscape, toCsv } from './csv';

describe('csv export helpers', () => {
  it('escapes commas, quotes, newlines and serialises objects', () => {
    expect(csvEscape('plain')).toBe('plain');
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(csvEscape('line\nbreak')).toBe('"line\nbreak"');
    expect(csvEscape(null)).toBe('');
    expect(csvEscape({ a: 1 })).toBe('"{""a"":1}"');
  });

  it('writes a header row and CRLF line endings', () => {
    const out = toCsv(
      [{ key: 'name', label: 'Name' }, { key: 'note', label: 'Note' }],
      [{ name: 'Ada', note: 'hello, world' }, { name: 'Grace', note: null }],
    );
    expect(out).toBe('Name,Note\r\nAda,"hello, world"\r\nGrace,\r\n');
  });
});
