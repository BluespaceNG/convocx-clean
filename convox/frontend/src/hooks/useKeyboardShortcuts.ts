import { useEffect } from 'react';

export interface KeyboardShortcut {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  handler: () => void;
  description?: string;
}

const isMac = typeof navigator !== 'undefined' && navigator.platform.toUpperCase().indexOf('MAC') >= 0;

export function useKeyboardShortcuts(shortcuts: KeyboardShortcut[], enabled = true) {
  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isInput =
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable;

      for (const shortcut of shortcuts) {
        const metaMatch = shortcut.metaKey !== undefined
          ? (isMac ? e.metaKey : e.ctrlKey) === shortcut.metaKey
          : true;
        const ctrlMatch = shortcut.ctrlKey !== undefined
          ? e.ctrlKey === shortcut.ctrlKey
          : true;
        const shiftMatch = shortcut.shiftKey !== undefined
          ? e.shiftKey === shortcut.shiftKey
          : true;

        if (
          e.key === shortcut.key &&
          metaMatch &&
          ctrlMatch &&
          shiftMatch
        ) {
          if (shortcut.key === 'Escape' || shortcut.key.length === 1 || shortcut.metaKey || shortcut.ctrlKey) {
            if (!shortcut.metaKey && !shortcut.ctrlKey && isInput) continue;
          }
          e.preventDefault();
          e.stopPropagation();
          shortcut.handler();
          return;
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [shortcuts, enabled]);
}

export function useGlobalEscape(handler: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handler();
      }
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [handler, enabled]);
}

export const SHORTCUT_SYMBOL = isMac ? '⌘' : 'Ctrl+';

export function formatShortcut(key: string, meta?: boolean, shift?: boolean): string {
  const parts: string[] = [];
  if (meta) parts.push(SHORTCUT_SYMBOL);
  if (shift) parts.push('⇧');
  const label = key.length === 1 ? key.toUpperCase() : key === 'Escape' ? 'Esc' : key;
  parts.push(label);
  return parts.join('');
}
