/**
 * Canned Responses (AllPost parity).
 *
 * Saved replies (platform = inline templates) an agent can drop into any
 * conversation from the inbox AI/composer area or copy straight from here.
 * Grouped by category with a token tray reference. Full CRUD over
 * /api/templates with platform pinned to 'inline'.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Dialog,
  DialogHeader,
  Layout,
  LayoutContent,
  TextArea,
  TextInput,
  useToast,
} from '@astryxdesign/core';
import { api } from '../../inbox/api';
import type { MessageTemplate } from '../../inbox/types';
import './pages.css';

const PlusIcon = () => (
  <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
    <path d="M12 4.5v15m7.5-7.5h-15" />
  </svg>
);

const TOKENS = ['first_name', 'last_name', 'email', 'phone', 'agent_name', 'workspace_name'];

export interface CannedPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function CannedPage(_props: CannedPageProps) {
  const toast = useToast();
  const [canned, setCanned] = useState<MessageTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftCategory, setDraftCategory] = useState('General');
  const [draftBody, setDraftBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<MessageTemplate | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { templates } = await api.listTemplates({ platform: 'inline' });
      setCanned(templates ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load canned responses');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return canned;
    return canned.filter((c) => c.name.toLowerCase().includes(q) || c.body.toLowerCase().includes(q));
  }, [canned, search]);

  const grouped = useMemo(() => {
    const map = new Map<string, MessageTemplate[]>();
    for (const t of visible ?? []) {
      const key = t.category || 'General';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(t);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [visible]);

  const copy = async (c: MessageTemplate) => {
    try {
      await navigator.clipboard.writeText(c.body);
      setCopied(c.id);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      toast({ body: 'Clipboard unavailable — select the text manually', type: 'error' });
    }
  };

  const save = async () => {
    const name = draftName.trim();
    if (!name || !draftBody.trim()) {
      toast({ body: 'Canned response needs a name and a body', type: 'error' });
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await api.updateTemplate(editingId, { name, category: draftCategory.trim() || 'General', body: draftBody });
        toast({ body: 'Canned response updated' });
      } else {
        await api.createTemplate({ platform: 'inline', name, category: draftCategory.trim() || 'General', body: draftBody });
        toast({ body: 'Canned response created' });
      }
      setEditorOpen(false);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const destroy = async () => {
    if (!deleting) return;
    try {
      await api.deleteTemplate(deleting.id);
      toast({ body: `${deleting.name} deleted` });
      setDeleting(null);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Delete failed', type: 'error' });
      setDeleting(null);
    }
  };

  return (
    <div className="ccx-templates ccx-page">
      <div className="ccx-page__header" data-testid="ccx-templates-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Canned Responses</h1>
          <p className="ccx-page__desc">Saved replies for fast triage.</p>
        </div>
      </div>
    <div className="ccx-channels__toolbar">
      <Button
        label="New canned response"
        icon={<PlusIcon />}
        variant="primary"
        onClick={() => {
          setEditingId(null);
          setDraftName('');
          setDraftCategory('General');
          setDraftBody('');
          setEditorOpen(true);
        }}
        data-testid="canned-new"
      />
      <div className="ccx-channels__toolbar-end">
        <div className="ccx-channels__search">
          <input
            placeholder="Search canned responses"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            data-testid="canned-search"
          />
        </div>
      </div>
    </div>

    {loading ? (
      <div className="ccx-channels__state" data-testid="canned-loading">Loading canned responses…</div>
    ) : error ? (
      <div className="ccx-channels__state ccx-channels__state--error" data-testid="canned-error">
        {error}
        <Button label="Retry" variant="ghost" onClick={() => void load()} />
      </div>
    ) : grouped.length === 0 ? (
      <div className="ccx-channels__state" data-testid="canned-empty">
        {search ? 'No canned responses match your search.' : 'No canned responses yet — create your first saved reply.'}
      </div>
    ) : (
      <div data-testid="canned-groups">
        {grouped.map(([category, items]) => (
          <div className="ccx-templates__group" key={category}>
            <div className="ccx-templates__group-head">
              <span className="ccx-templates__group-name">{category}</span>
              <span className="ccx-templates__group-count">{items.length}</span>
            </div>
            <div className="ccx-templates__list">
              {items.map((c) => (
                <div className="ccx-templates__row" key={c.id} data-testid="canned-row">
                  <div className="ccx-templates__row-main">
                    <span className="ccx-templates__name">{c.name}</span>
                    <span className="ccx-templates__body-preview">{c.body}</span>
                  </div>
                  <span className="ccx-templates__row-actions">
                    <Button
                      label={copied === c.id ? 'Copied!' : `Copy ${c.name}`}
                      variant="ghost"
                      size="sm"
                      onClick={() => void copy(c)}
                      data-testid={`canned-copy-${c.id}`}
                    />
                    <Button
                      label={`Edit ${c.name}`}
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEditingId(c.id);
                        setDraftName(c.name);
                        setDraftCategory(c.category || 'General');
                        setDraftBody(c.body);
                        setEditorOpen(true);
                      }}
                      data-testid={`canned-edit-${c.id}`}
                    />
                    <Button label={`Delete ${c.name}`} variant="ghost" size="sm" onClick={() => setDeleting(c)} data-testid={`canned-delete-${c.id}`} />
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    )}

    <Dialog isOpen={editorOpen} onOpenChange={setEditorOpen} width={560}>
      <Layout
        header={<DialogHeader title={editingId ? 'Edit canned response' : 'New canned response'} onOpenChange={setEditorOpen} />}
        content={
          <LayoutContent>
            <div className="ccx-templates__editor">
              <div className="ccx-templates__editor-row">
                <TextInput autoComplete="off" label="Name" value={draftName} onChange={setDraftName} data-testid="canned-name-input" />
                <TextInput autoComplete="off" label="Category" value={draftCategory} onChange={setDraftCategory} data-testid="canned-category-input" />
              </div>
              <div className="ccx-templates__field">
                <span className="ccx-templates__field-label">Reply body — click a token to insert</span>
                <TextArea label="" value={draftBody} onChange={(v) => setDraftBody(v)} data-testid="canned-body-input" />
              </div>
              <div className="ccx-templates__tokens">
                <div className="ccx-templates__tokens-group">
                  <span className="ccx-templates__tokens-group-label">Tokens</span>
                  <span className="ccx-templates__tokens-chips">
                    {TOKENS.map((tk) => (
                      <button
                        key={tk}
                        type="button"
                        className="ccx-templates__token-chip"
                        onClick={() => setDraftBody((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}{{${tk}}}`)}
                        data-testid={`canned-token-${tk}`}
                      >
                        {`{{${tk}}}`}
                      </button>
                    ))}
                  </span>
                </div>
              </div>
              <div className="ccx-channels__cred-actions">
                <Button label="Cancel" variant="ghost" onClick={() => setEditorOpen(false)} />
                <Button label={editingId ? 'Save' : 'Create'} variant="primary" isDisabled={saving} onClick={() => void save()} data-testid="canned-save" />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>

    <Dialog isOpen={deleting != null} onOpenChange={(o) => !o && setDeleting(null)}>
      <Layout
        header={<DialogHeader title={`Delete ${deleting?.name ?? 'canned response'}?`} onOpenChange={() => setDeleting(null)} />}
        content={
          <LayoutContent>
            <div className="ccx-channels__dialog-body">
              <p className="ccx-channels__cred-desc">This removes the saved reply. Nothing already sent is affected.</p>
              <div className="ccx-channels__cred-actions">
                <Button label="Cancel" variant="ghost" onClick={() => setDeleting(null)} />
                <Button label="Delete" variant="destructive" onClick={() => void destroy()} data-testid="canned-delete-confirm" />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>
  </div>
  );
}
