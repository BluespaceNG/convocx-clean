import { describe, it, expect } from 'vitest';
import { normalizeDisabledModules, getEffectiveDisabledModules, getWorkspaceDisabledModules } from './workspaceModules';

describe('workspace modules', () => {
  it('normalizes module keys, drops unknown values and dedupes', () => {
    expect(normalizeDisabledModules(['growth', 'PHONE', 'growth', 'bogus'])).toEqual(['growth', 'phone']);
    expect(normalizeDisabledModules('["ai","apps"]')).toEqual(['ai', 'apps']);
    expect(normalizeDisabledModules('not json')).toEqual([]);
    expect(normalizeDisabledModules(null)).toEqual([]);
  });

  it('reads disabled modules from workspace settings', async () => {
    const pg = { query: async () => ({ rows: [{ value: ['growth', 'phone'] }] }) };
    expect(await getWorkspaceDisabledModules(pg as never, 'ws-1')).toEqual(['growth', 'phone']);
    const failing = { query: async () => { throw new Error('db down'); } };
    expect(await getWorkspaceDisabledModules(failing as never, 'ws-1')).toEqual([]);
    expect(await getWorkspaceDisabledModules({ query: async () => ({ rows: [] }) } as never, null)).toEqual([]);
  });

  it('merges workspace switches with bundle-host defaults only on bundle hosts', async () => {
    const pg = { query: async () => ({ rows: [{ value: ['growth'] }] }) };
    expect(await getEffectiveDisabledModules(pg as never, 'ws-1', 'app.convocx.com')).toEqual(['growth']);
    const bundle = await getEffectiveDisabledModules(pg as never, 'ws-1', 'inbox.allpost.co');
    expect(bundle).toContain('growth');
  });
});
