import { useState, useEffect, useCallback } from 'react';
import { post } from '../api/client';

const STARRED_KEY = 'convox:starred';
const ARCHIVED_KEY = 'convox:archived';

function loadSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr);
    }
  } catch {
    // localStorage parse failures are non-critical — return empty set
  }
  return new Set();
}

function saveSet(key: string, set: Set<string>) {
  localStorage.setItem(key, JSON.stringify(Array.from(set)));
}

export function useConversationFlags(token: string | null) {
  const [starredIds, setStarredIds] = useState<Set<string>>(() => loadSet(STARRED_KEY));
  const [archivedIds, setArchivedIds] = useState<Set<string>>(() => loadSet(ARCHIVED_KEY));

  useEffect(() => {
    saveSet(STARRED_KEY, starredIds);
  }, [starredIds]);

  useEffect(() => {
    saveSet(ARCHIVED_KEY, archivedIds);
  }, [archivedIds]);

  const toggleStarred = useCallback((id: string) => {
    setStarredIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      if (token) {
        post(`/conversations/${id}/star`, {}).catch(() => {});
      }
      return next;
    });
  }, [token]);

  const toggleArchived = useCallback((id: string) => {
    setArchivedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      if (token) {
        post(`/conversations/${id}/archive`, {}).catch(() => {});
      }
      return next;
    });
  }, [token]);

  return { starredIds, archivedIds, toggleStarred, toggleArchived };
}
