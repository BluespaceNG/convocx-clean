import { useEffect, useCallback } from 'react';

export function useUnsavedChanges(hasUnsavedChanges: boolean, message?: string) {
  const defaultMsg = 'You have unsaved changes. Are you sure you want to leave?';

  const handleBeforeUnload = useCallback((e: BeforeUnloadEvent) => {
    if (hasUnsavedChanges) {
      e.preventDefault();
      e.returnValue = '';
    }
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (hasUnsavedChanges) {
      window.addEventListener('beforeunload', handleBeforeUnload);
    }
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasUnsavedChanges, handleBeforeUnload]);

  const confirmLeave = useCallback((): boolean => {
    if (!hasUnsavedChanges) return true;
    return window.confirm(message || defaultMsg);
  }, [hasUnsavedChanges, message]);

  return { confirmLeave };
}
