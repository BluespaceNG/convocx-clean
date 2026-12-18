import { describe, it, expect } from 'vitest';
import { THEME_MODE_STORAGE_KEY, readThemeModePreference, writeThemeModePreference } from './modePreference';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

describe('theme mode preference', () => {
  it('roundtrips dark and light choices across reloads', () => {
    const store = memoryStorage();
    expect(readThemeModePreference(store)).toBeNull();
    writeThemeModePreference('dark', store);
    expect(store.getItem(THEME_MODE_STORAGE_KEY)).toBe('dark');
    expect(readThemeModePreference(store)).toBe('dark');
    writeThemeModePreference('light', store);
    expect(readThemeModePreference(store)).toBe('light');
  });

  it('ignores invalid stored values and storage failures', () => {
    const store = memoryStorage();
    store.setItem(THEME_MODE_STORAGE_KEY, 'sepia');
    expect(readThemeModePreference(store)).toBeNull();
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(readThemeModePreference(broken)).toBeNull();
    expect(() => writeThemeModePreference('dark', broken)).not.toThrow();
  });
});
