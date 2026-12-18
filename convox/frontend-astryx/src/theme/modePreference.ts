/**
 * Browser-persisted light/dark preference from the top-nav theme toggle.
 * A missing value means "follow the default / workspace appearance"; an
 * explicit user toggle wins across refreshes and workspace reloads.
 */
export type StoredThemeMode = 'light' | 'dark';
export const THEME_MODE_STORAGE_KEY = 'convox_theme_mode';

export function readThemeModePreference(storage?: Pick<Storage, 'getItem'>): StoredThemeMode | null {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    const raw = store?.getItem(THEME_MODE_STORAGE_KEY);
    return raw === 'dark' || raw === 'light' ? raw : null;
  } catch {
    return null;
  }
}

export function writeThemeModePreference(mode: StoredThemeMode, storage?: Pick<Storage, 'setItem'>): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    store?.setItem(THEME_MODE_STORAGE_KEY, mode);
  } catch {
    /* private mode / storage denied: toggle still works for this tab */
  }
}
