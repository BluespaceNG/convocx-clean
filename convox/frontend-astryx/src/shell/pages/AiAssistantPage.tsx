/**
 * AI Assistant — auto-reply controls + learned customer memories.
 *
 * Workspace settings (workspace_settings.aiAssistant) control automatic
 * responses on connected channels and whether Brand Voice/knowledge base and
 * learned memories ground the prompts. Memories can be inspected, deleted,
 * added manually or learned from recent contact chats.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import type { AiMemory, UnifiedContact } from '../../inbox/types';
import { PageHeader, EmptyBlock } from '../ui';
import './pages.css';

export interface AiAssistantPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
  /** Sub-view when embedded inside the consolidated AI hub. */
  section?: 'all' | 'assistant' | 'memories';
  /** Render without the page chrome/header (hub tab content). */
  embedded?: boolean;
}

const CHANNELS = [
  { value: 'website', label: 'Website widget' },
  { value: 'email', label: 'Email' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'facebook', label: 'Messenger' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'telegram', label: 'Telegram' },
];
const DEFAULT_CHANNELS = CHANNELS.map((c) => c.value);
const KINDS = [
  { value: 'fact', label: 'Fact' },
  { value: 'preference', label: 'Preference' },
  { value: 'objection', label: 'Objection / issue' },
  { value: 'commitment', label: 'Commitment' },
  { value: 'identity', label: 'Identity' },
];

interface AssistantSettings {
  autoReplyEnabled: boolean;
  autoReplyChannels: string[];
  useMemories: boolean;
  useKnowledgeBase: boolean;
}

const DEFAULT_SETTINGS: AssistantSettings = {
  autoReplyEnabled: false,
  autoReplyChannels: DEFAULT_CHANNELS,
  useMemories: true,
  useKnowledgeBase: true,
};

export function AiAssistantPage({ section = 'all', embedded = false }: AiAssistantPageProps) {
  const toast = useToast();
  const [settings, setSettings] = useState<AssistantSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [memories, setMemories] = useState<AiMemory[]>([]);
  const [contacts, setContacts] = useState<UnifiedContact[]>([]);
  const [memoriesLoading, setMemoriesLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState('');
  const [newContactId, setNewContactId] = useState('');
  const [newKind, setNewKind] = useState('fact');
  const [newContent, setNewContent] = useState('');
  const [adding, setAdding] = useState(false);
  const [learning, setLearning] = useState(false);

  const loadMemories = useCallback(async () => {
    setMemoriesLoading(true);
    try {
      const res = await api.listAiMemories({ limit: 200 });
      setMemories(res.memories ?? []);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Failed to load memories', type: 'error' });
    } finally {
      setMemoriesLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void (async () => {
      try {
        const stored = await api.workspaceSettings();
        const raw = (stored as { aiAssistant?: Partial<AssistantSettings> }).aiAssistant ?? {};
        setSettings({
          autoReplyEnabled: raw.autoReplyEnabled === true,
          autoReplyChannels: Array.isArray(raw.autoReplyChannels) ? raw.autoReplyChannels : DEFAULT_CHANNELS,
          useMemories: raw.useMemories !== false,
          useKnowledgeBase: raw.useKnowledgeBase !== false,
        });
      } catch {
        /* defaults */
      } finally {
        setLoading(false);
      }
    })();
    void loadMemories();
    void api.listContacts().then((r) => setContacts(r.contacts ?? [])).catch(() => setContacts([]));
  }, [loadMemories]);

  const patch = (p: Partial<AssistantSettings>) => {
    setSettings((prev) => ({ ...prev, ...p }));
    setDirty(true);
  };

  const toggleChannel = (channel: string) => {
    const has = settings.autoReplyChannels.includes(channel);
    patch({ autoReplyChannels: has ? settings.autoReplyChannels.filter((c) => c !== channel) : [...settings.autoReplyChannels, channel] });
  };

  const save = async () => {
    setSaving(true);
    try {
      await api.updateWorkspaceSettings({ aiAssistant: settings });
      setDirty(false);
      toast({ body: 'AI Assistant settings saved' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not save AI settings', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const addMemory = async () => {
    if (!newContent.trim()) return;
    setAdding(true);
    try {
      const res = await api.createAiMemory({
        content: newContent.trim(), kind: newKind, contactId: newContactId || null,
      });
      setMemories((prev) => [{ ...res.memory, contact_name: contacts.find((c) => c.id === newContactId)?.name ?? null }, ...prev]);
      setNewContent('');
      toast({ body: 'Memory added' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not add memory', type: 'error' });
    } finally {
      setAdding(false);
    }
  };

  const removeMemory = async (id: string) => {
    try {
      await api.deleteAiMemory(id);
      setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not delete memory', type: 'error' });
    }
  };

  const learnFromContact = async () => {
    if (!newContactId) {
      toast({ body: 'Choose a contact to learn from their recent chats', type: 'error' });
      return;
    }
    setLearning(true);
    try {
      const res = await api.learnAiMemories({ contactId: newContactId });
      await loadMemories();
      toast({ body: res.saved > 0 ? `Learned ${res.saved} new memor${res.saved === 1 ? 'y' : 'ies'}` : 'No new memories found in that contact’s chats' });
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Could not learn from chats', type: 'error' });
    } finally {
      setLearning(false);
    }
  };

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return memories.filter((m) => {
      if (kindFilter && m.kind !== kindFilter) return false;
      if (q && !`${m.content} ${m.contact_name ?? ''} ${m.source}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [memories, search, kindFilter]);

  const stats = useMemo(() => {
    const byKind: Record<string, number> = {};
    const bySource: Record<string, number> = {};
    for (const m of memories) {
      byKind[m.kind] = (byKind[m.kind] ?? 0) + 1;
      bySource[m.source] = (bySource[m.source] ?? 0) + 1;
    }
    return { byKind, bySource };
  }, [memories]);

  return (
    <div className={embedded ? 'ccx-ai-page__panel' : 'ccx-ai-page ccx-page'}>
      {!embedded && (
        <PageHeader
          title="AI Assistant"
          description="Teach the AI from chats and calls, inspect its customer memories, and control automatic responses across channels."
          testId="ccx-ai-page-header"
        />
      )}

      {(section === 'all' || section === 'assistant') && (
      <section className="ccx-ai-page__card" data-testid="ai-settings-card">
        <div className="ccx-ai-page__card-head">
          <div>
            <h2 className="ccx-ai-page__card-title">Auto-reply &amp; memory settings</h2>
            <p className="ccx-ai-page__card-desc">
              When enabled, the assistant replies automatically to inbound messages on the selected channels using Brand Voice, the knowledge base, CRM context and learned customer memories.
            </p>
          </div>
          <Button label={saving ? 'Saving…' : dirty ? 'Save settings' : 'Saved'} variant="primary" isDisabled={saving || !dirty} onClick={() => void save()} data-testid="ai-assistant-save" />
        </div>
        {loading ? (
          <div className="ccx-channels__state">Loading AI settings…</div>
        ) : (
          <div className="ccx-ai-page__settings">
            <label className="ccx-ai-page__toggle">
              <input type="checkbox" checked={settings.autoReplyEnabled} onChange={(e) => patch({ autoReplyEnabled: e.target.checked })} data-testid="ai-assistant-enabled" />
              <span>
                <strong>Auto-reply to customers</strong>
                <small>Website widget uses its own per-channel AI toggle as well; other channels use this switch.</small>
              </span>
            </label>
            <div className="ccx-ai-page__channels" data-testid="ai-assistant-channels">
              <span className="ccx-ai-page__label">Channels</span>
              <div className="ccx-ai-page__channel-grid">
                {CHANNELS.map((ch) => (
                  <label key={ch.value} className="ccx-ai-page__channel">
                    <input
                      type="checkbox"
                      checked={settings.autoReplyChannels.includes(ch.value)}
                      onChange={() => toggleChannel(ch.value)}
                      data-testid={`ai-assistant-channel-${ch.value}`}
                    />
                    <span>{ch.label}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="ccx-ai-page__grounding">
              <label className="ccx-ai-page__toggle ccx-ai-page__toggle--compact">
                <input type="checkbox" checked={settings.useMemories} onChange={(e) => patch({ useMemories: e.target.checked })} data-testid="ai-assistant-use-memories" />
                <span><strong>Use learned memories</strong><small>Inject customer memories into replies and call summaries.</small></span>
              </label>
              <label className="ccx-ai-page__toggle ccx-ai-page__toggle--compact">
                <input type="checkbox" checked={settings.useKnowledgeBase} onChange={(e) => patch({ useKnowledgeBase: e.target.checked })} data-testid="ai-assistant-use-kb" />
                <span><strong>Use knowledge base</strong><small>Ground replies in help articles and policies.</small></span>
              </label>
            </div>
          </div>
        )}
      </section>
      )}

      {(section === 'all' || section === 'memories') && (
      <section className="ccx-ai-page__card" data-testid="ai-memories-card">
        <div className="ccx-ai-page__card-head">
          <div>
            <h2 className="ccx-ai-page__card-title">Customer memories <span className="ccx-contact-preview__count">{memories.length}</span></h2>
            <p className="ccx-ai-page__card-desc">
              Durable facts, preferences, objections, commitments and identity details learned from calls and chats. The assistant uses these to personalize replies and summaries.
            </p>
          </div>
          <div className="ccx-ai-page__actions">
            <Button label={memoriesLoading ? 'Refreshing…' : 'Refresh'} variant="ghost" size="sm" isDisabled={memoriesLoading} onClick={() => void loadMemories()} data-testid="ai-memories-refresh" />
            <Button label={learning ? 'Learning…' : 'Learn from selected contact’s chats'} variant="ghost" size="sm" isDisabled={learning || !newContactId} onClick={() => void learnFromContact()} data-testid="ai-learn-contact" />
          </div>
        </div>

        <div className="ccx-ai-page__stats" data-testid="ai-memory-stats">
          {KINDS.map((k) => (
            <span key={k.value} className="ccx-ai-page__stat">
              <strong>{stats.byKind[k.value] ?? 0}</strong> {k.label.toLowerCase()}
            </span>
          ))}
          <span className="ccx-ai-page__stat"><strong>{stats.bySource.call ?? 0}</strong> from calls</span>
          <span className="ccx-ai-page__stat"><strong>{stats.bySource.chat ?? 0}</strong> from chats</span>
        </div>

        <div className="ccx-ai-memory-composer ccx-ai-page__composer">
          <select className="ccx-ui-select ccx-ai-page__composer-contact" value={newContactId} onChange={(e) => setNewContactId(e.target.value)} aria-label="Contact" data-testid="ai-memory-contact">
            <option value="">No contact (workspace-wide)</option>
            {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}{c.email ? ` · ${c.email}` : ''}</option>)}
          </select>
          <select className="ccx-ui-select ccx-ai-memory-composer__kind" value={newKind} onChange={(e) => setNewKind(e.target.value)} aria-label="Memory kind" data-testid="ai-memory-kind">
            {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
          <input
            className="ccx-contact-tasks__input"
            placeholder="Add a customer memory…"
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addMemory(); } }}
            aria-label="Memory content"
            data-testid="ai-memory-content"
          />
          <Button label={adding ? 'Adding…' : 'Add memory'} variant="primary" size="sm" isDisabled={adding || !newContent.trim()} onClick={() => void addMemory()} data-testid="ai-memory-add" />
        </div>

        <div className="ccx-ai-page__filters">
          <div className="ccx-channels__search">
            <input type="search" placeholder="Search memories…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search memories" data-testid="ai-memory-search" />
          </div>
          <select className="ccx-ui-select" value={kindFilter} onChange={(e) => setKindFilter(e.target.value)} aria-label="Filter by kind" data-testid="ai-memory-kind-filter">
            <option value="">All kinds</option>
            {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
        </div>

        {memoriesLoading ? (
          <div className="ccx-channels__state" data-testid="ai-memories-loading">Loading memories…</div>
        ) : visible.length === 0 ? (
          <EmptyBlock testId="ai-memories-empty">
            No memories match yet. Resolve a conversation, save a call transcript, or add a memory manually.
          </EmptyBlock>
        ) : (
          <div className="ccx-ai-memory-list" data-testid="ai-memory-list">
            {visible.map((m) => (
              <div className="ccx-ai-memory" key={m.id} data-testid={`ai-memory-${m.id}`}>
                <div className="ccx-ai-memory__head">
                  <span className={`ccx-ai-memory__kind ccx-ai-memory__kind--${m.kind}`}>{m.kind}</span>
                  <span className="ccx-ai-memory__source">
                    from {m.source}{m.contact_name ? ` · ${m.contact_name}` : ''}
                  </span>
                  <button type="button" className="ccx-contact-task__remove" aria-label="Delete memory" onClick={() => void removeMemory(m.id)} data-testid={`ai-memory-delete-${m.id}`}>×</button>
                </div>
                <p className="ccx-ai-memory__content">{m.content}</p>
              </div>
            ))}
          </div>
        )}
      </section>
      )}
    </div>
  );
}
