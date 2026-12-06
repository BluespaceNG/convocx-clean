import React, { useState, useEffect, useRef, useCallback, useMemo, createContext, useContext } from 'react';

interface CommandItem {
  id: string;
  label: string;
  shortcut?: string;
  group: string;
  action: () => void;
}

interface CommandPaletteContextType {
  open: () => void;
  close: () => void;
  isOpen: boolean;
  registerItems: (items: CommandItem[]) => () => void;
}

const CommandPaletteContext = createContext<CommandPaletteContextType>({
  open: () => {},
  close: () => {},
  isOpen: false,
  registerItems: () => () => {},
});

export const useCommandPalette = () => useContext(CommandPaletteContext);

const NAV_GROUPS: Record<string, { label: string; icon: JSX.Element }> = {
  navigation: {
    label: 'Navigation',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>
      </svg>
    ),
  },
  conversations: {
    label: 'Conversations',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
      </svg>
    ),
  },
  contacts: {
    label: 'Contacts',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>
      </svg>
    ),
  },
  actions: {
    label: 'Actions',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>
      </svg>
    ),
  },
};

function NavGroupIcon({ group }: { group: string }) {
  return NAV_GROUPS[group]?.icon || null;
}

export function CommandPaletteProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const registeredItemsRef = useRef<CommandItem[]>([]);
  const registrationsRef = useRef<Set<symbol>>(new Set());

  const registerItems = useCallback((items: CommandItem[]) => {
    const id = Symbol();
    registrationsRef.current.add(id);
    registeredItemsRef.current = [...registeredItemsRef.current, ...items];
    return () => {
      registrationsRef.current.delete(id);
      registeredItemsRef.current = registeredItemsRef.current.filter(
        (item) => items.indexOf(item) === -1
      );
    };
  }, []);

  const filteredItems = useMemo(() => {
    if (!query.trim()) return registeredItemsRef.current;
    const q = query.toLowerCase();
    return registeredItemsRef.current.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q)
    );
  }, [query]);

  const groupedItems = useMemo(() => {
    const groups: Record<string, CommandItem[]> = {};
    for (const item of filteredItems) {
      if (!groups[item.group]) groups[item.group] = [];
      groups[item.group].push(item);
    }
    return groups;
  }, [filteredItems]);

  const open = useCallback(() => {
    setIsOpen(true);
    setQuery('');
    setSelectedIndex(0);
  }, []);

  const close = useCallback(() => {
    setIsOpen(false);
    setQuery('');
    setSelectedIndex(0);
  }, []);

  useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => inputRef.current?.focus(), 0);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!isOpen) return;
    const selected = document.querySelector('[data-command-selected="true"]');
    selected?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex, isOpen]);

  const executeAction = useCallback((index: number) => {
    if (index >= 0 && index < filteredItems.length) {
      const item = filteredItems[index];
      close();
      setTimeout(() => item.action(), 0);
    }
  }, [filteredItems, close]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    switch (e.key) {
      case 'ArrowDown': {
        e.preventDefault();
        setSelectedIndex((prev) =>
          prev < filteredItems.length - 1 ? prev + 1 : 0
        );
        break;
      }
      case 'ArrowUp': {
        e.preventDefault();
        setSelectedIndex((prev) =>
          prev > 0 ? prev - 1 : filteredItems.length - 1
        );
        break;
      }
      case 'Enter': {
        e.preventDefault();
        executeAction(selectedIndex);
        break;
      }
      case 'Escape': {
        e.preventDefault();
        close();
        break;
      }
    }
  }, [filteredItems.length, selectedIndex, executeAction, close]);

  if (!isOpen) {
    return (
      <CommandPaletteContext.Provider value={{ open, close, isOpen, registerItems }}>
        {children}
      </CommandPaletteContext.Provider>
    );
  }

  const groupNames = Object.keys(groupedItems);
  let itemIndex = -1;

  return (
    <CommandPaletteContext.Provider value={{ open, close, isOpen, registerItems }}>
      {children}
      <div
        onClick={close}
        style={{
          position: 'fixed',
          inset: 0,
          background: 'var(--bg-overlay)',
          zIndex: 'var(--z-modal)',
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'center',
          paddingTop: '15vh',
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Command palette"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={handleKeyDown}
          style={{
            width: '100%',
            maxWidth: '560px',
            background: 'var(--bg-surface-raised)',
            borderRadius: 'var(--radius-2xl)',
            boxShadow: 'var(--shadow-xl)',
            border: '1px solid var(--border-subtle)',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-3)',
            padding: 'var(--space-4)',
            borderBottom: '1px solid var(--border-subtle)',
          }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
            </svg>
            <input
              ref={inputRef}
              type="text"
              placeholder="Search commands..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{
                flex: 1,
                background: 'transparent',
                border: 'none',
                color: 'var(--text-primary)',
                fontSize: 'var(--text-base)',
                outline: 'none',
                minHeight: 'auto',
                fontFamily: 'inherit',
              }}
            />
            <kbd style={{
              fontSize: 'var(--text-xs)',
              color: 'var(--text-muted)',
              background: 'var(--bg-surface-sunken)',
              borderRadius: 'var(--radius-sm)',
              padding: '2px var(--space-2)',
              border: '1px solid var(--border-subtle)',
              fontFamily: 'var(--font-mono)',
            }}>
              esc
            </kbd>
          </div>

          <div
            ref={listRef}
            style={{
              maxHeight: '360px',
              overflow: 'auto',
              padding: 'var(--space-2)',
            }}
          >
            {filteredItems.length === 0 && (
              <div style={{
                padding: 'var(--space-8)',
                textAlign: 'center',
                color: 'var(--text-muted)',
                fontSize: 'var(--text-sm)',
              }}>
                No results for "{query}"
              </div>
            )}

            {groupNames.map((group) => {
              const items = groupedItems[group];
              const groupMeta = NAV_GROUPS[group];
              return (
                <div key={group} style={{ marginBottom: 'var(--space-2)' }}>
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--space-2)',
                    padding: 'var(--space-2) var(--space-3)',
                    color: 'var(--text-muted)',
                    fontSize: 'var(--text-xs)',
                    fontWeight: 'var(--font-weight-semibold)',
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                  }}>
                    <NavGroupIcon group={group} />
                    {groupMeta?.label || group}
                  </div>
                  {items.map((item) => {
                    itemIndex++;
                    const isSelected = itemIndex === selectedIndex;
                    return (
                      <button
                        key={item.id}
                        data-command-selected={isSelected}
                        onClick={() => {
                          close();
                          setTimeout(() => item.action(), 0);
                        }}
                        onMouseEnter={() => setSelectedIndex(itemIndex)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          width: '100%',
                          padding: 'var(--space-2) var(--space-3)',
                          borderRadius: 'var(--radius-md)',
                          border: 'none',
                          background: isSelected ? 'var(--interactive-primary-subtle)' : 'transparent',
                          color: isSelected ? 'var(--text-primary)' : 'var(--text-primary)',
                          cursor: 'pointer',
                          fontSize: 'var(--text-sm)',
                          fontFamily: 'inherit',
                          textAlign: 'left',
                          minHeight: '36px',
                        }}
                      >
                        <span>{item.label}</span>
                        {item.shortcut && (
                          <kbd style={{
                            fontSize: 'var(--text-xs)',
                            color: 'var(--text-muted)',
                            background: 'var(--bg-surface-sunken)',
                            borderRadius: 'var(--radius-sm)',
                            padding: '1px var(--space-2)',
                            border: '1px solid var(--border-subtle)',
                            fontFamily: 'var(--font-mono)',
                          }}>
                            {item.shortcut}
                          </kbd>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>

          <div style={{
            display: 'flex',
            gap: 'var(--space-4)',
            padding: 'var(--space-2) var(--space-4)',
            borderTop: '1px solid var(--border-subtle)',
            fontSize: 'var(--text-xs)',
            color: 'var(--text-muted)',
          }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-1)' }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>
              </svg>
              navigate
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-1)' }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/>
              </svg>
              select
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-1)' }}>
              <kbd style={{
                fontSize: 'var(--text-xs)',
                color: 'var(--text-muted)',
                background: 'var(--bg-surface-sunken)',
                borderRadius: 'var(--radius-sm)',
                padding: '0 var(--space-1)',
                border: '1px solid var(--border-subtle)',
                fontFamily: 'var(--font-mono)',
              }}>esc</kbd>
              close
            </span>
          </div>
        </div>
      </div>
    </CommandPaletteContext.Provider>
  );
}
