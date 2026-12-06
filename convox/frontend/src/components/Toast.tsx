import React, { createContext, useContext, useState, useCallback } from 'react';

type ToastKind = 'success' | 'error' | 'info';

interface Toast {
  id: number;
  message: string;
  kind: ToastKind;
}

interface ToastContextType {
  addToast: (message: string, kind?: ToastKind) => void;
}

const ToastContext = createContext<ToastContextType>({ addToast: () => {} });
export const useToast = () => useContext(ToastContext);

let nextId = 0;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const addToast = useCallback((message: string, kind: ToastKind = 'success') => {
    const id = nextId++;
    setToasts((prev) => [...prev, { id, message, kind }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const removeToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const colors: Record<ToastKind, { bg: string; fg: string; icon: JSX.Element }> = {
    success: {
      bg: 'var(--status-success-bg)',
      fg: 'var(--status-success-fg)',
      icon: <><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></>,
    },
    error: {
      bg: 'var(--status-danger-bg)',
      fg: 'var(--status-danger-fg)',
      icon: <><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></>,
    },
    info: {
      bg: 'var(--interactive-primary-subtle)',
      fg: 'var(--interactive-primary)',
      icon: <><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></>,
    },
  };

  return (
    <ToastContext.Provider value={{ addToast }}>
      {children}
      <div style={{
        position: 'fixed', bottom: 'var(--space-6)', right: 'var(--space-6)',
        display: 'flex', flexDirection: 'column-reverse', gap: 'var(--space-3)',
        zIndex: 9999, pointerEvents: 'none',
      }}>
        {toasts.map((t) => {
          const c = colors[t.kind];
          return (
            <div
              key={t.id}
              role={t.kind === 'error' ? 'alert' : 'status'}
              aria-live={t.kind === 'error' ? 'assertive' : 'polite'}
              style={{
                background: c.bg,
                color: c.fg,
                padding: 'var(--space-3) var(--space-4)',
                borderRadius: 'var(--radius-md)',
                fontSize: 'var(--text-sm)',
                fontWeight: 'var(--font-weight-medium)',
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-3)',
                boxShadow: 'var(--shadow-lg)',
                border: '1px solid var(--border-subtle)',
                pointerEvents: 'auto',
                minWidth: '280px',
                maxWidth: '420px',
                fontFamily: 'var(--font-sans)',
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                {c.icon}
              </svg>
              <span style={{ flex: 1 }}>{t.message}</span>
              <button
                onClick={() => removeToast(t.id)}
                aria-label="Dismiss"
                style={{
                  background: 'none', border: 'none', color: 'inherit',
                  cursor: 'pointer', padding: 0, display: 'flex', opacity: 0.6,
                  minHeight: 'auto', minWidth: 'auto',
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
