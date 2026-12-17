// ConvoCX unified inbox — keyboard shortcuts legend (CON-845).
//
// Cmd/Ctrl+K is owned by the app-shell GlobalSearch modal (server-side search
// across conversations, messages, contacts, companies, articles, templates
// and campaigns). This component only keeps the inbox-local single-key quick
// shortcuts (s = open, r = resolved, u = unassigned, / = focus queue search).

import { useEffect } from 'react';
import { Kbd } from '@astryxdesign/core';
import type { ChannelFilter, StatusFilter } from './useInbox';

export interface CommandActions {
  setStatusFilter: (s: StatusFilter) => void;
  setChannelFilter: (c: ChannelFilter) => void;
  selectConversation: (id: string) => void;
  setStatus: (s: import('./types').ConversationStatus) => void;
  assignTo: (userId: string | null) => void;
  toggleStar: () => void;
  toggleArchive: () => void;
  focusSearch: () => void;
}

interface CommandBarProps {
  actions: Pick<CommandActions, 'setStatusFilter' | 'focusSearch'>;
  enabled?: boolean;
}

export function CommandBar({ actions, enabled = true }: CommandBarProps) {
  // Global quick shortcuts (Cmd/Ctrl+K and the command palette are handled by
  // the app-shell GlobalSearch so the two modals never overlap).
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isTyping = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable;
      if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        actions.setStatusFilter('open');
      } else if (key === 'r') {
        e.preventDefault();
        actions.setStatusFilter('resolved');
      } else if (key === 'u') {
        e.preventDefault();
        actions.setStatusFilter('unassigned');
      } else if (key === '/') {
        e.preventDefault();
        actions.focusSearch();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, enabled]);

  return (
    <div className="ccx-shortcuts" data-testid="inbox-shortcuts" aria-label="Keyboard shortcuts">
      <span><Kbd keys="mod+k" /> Global search</span>
      <span><Kbd keys="s" /> Open</span>
      <span><Kbd keys="r" /> Resolved</span>
      <span><Kbd keys="u" /> Unassigned</span>
      <span><Kbd keys="/" /> Search</span>
    </div>
  );
}
