/**
 * Knowledge Base — shared answers and help-centre content.
 *
 * Article CRUD with categories, persisted server-side per workspace
 * (/api/knowledge). Agent facing: articles become suggested links in AI
 * replies.
 */
import { useEffect, useMemo, useState } from 'react';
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
import './pages.css';


interface Article {
  id: string;
  title: string;
  category: string;
  body: string;
  updated_at: string;
}

const SEED: Article[] = [
  {
    id: 'seed-1',
    title: 'Reply time SLA',
    category: 'Policies',
    body: 'We answer WhatsApp and web-chat messages within 4 business hours. Email replies go out within one business day.',
    updated_at: new Date().toISOString(),
  },
  {
    id: 'seed-2',
    title: 'Refund window',
    category: 'Billing',
    body: 'Customers can request a full refund within 14 days of payment. Process from Billing → Subscriptions, then confirm in writing.',
    updated_at: new Date().toISOString(),
  },
];

export interface KnowledgePageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function KnowledgePage(_props: KnowledgePageProps) {
  const toast = useToast();
  const [articles, setArticles] = useState<Article[]>([]);
  const [search, setSearch] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftCategory, setDraftCategory] = useState('General');
  const [draftBody, setDraftBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<Article | null>(null);

  const load = async () => {
    try {
      const r = await api.listKnowledge();
      let rows = r.articles ?? [];
      // Seed starter content once per browser so a fresh workspace is never hollow.
      if (rows.length === 0 && !localStorage.getItem('convox.kb-seeded')) {
        for (const seed of SEED) {
          try { await api.createKnowledge({ title: seed.title, category: seed.category, body: seed.body }); } catch { /* best-effort */ }
        }
        localStorage.setItem('convox.kb-seeded', '1');
        rows = (await api.listKnowledge().catch(() => ({ articles: rows }))).articles ?? rows;
      }
      setArticles(rows.map((a) => ({ ...a, updated_at: a.updated_at })));
    } catch (err) {
      toast({ body: err instanceof Error ? err.message : 'Could not load articles', type: 'error' });
    }
  };

  useEffect(() => { void load(); }, []);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return articles;
    return articles.filter(
      (a) => a.title.toLowerCase().includes(q) || a.body.toLowerCase().includes(q) || a.category.toLowerCase().includes(q),
    );
  }, [articles, search]);

  const grouped = useMemo(() => {
    const map = new Map<string, Article[]>();
    for (const a of visible) {
      const key = a.category || 'General';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(a);
    }
    return [...map.entries()].sort((x, y) => x[0].localeCompare(y[0]));
  }, [visible]);

  const save = async () => {
    const title = draftTitle.trim();
    if (!title || !draftBody.trim()) {
      toast({ body: 'Article needs a title and a body', type: 'error' });
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await api.updateKnowledge(editingId, { title, category: draftCategory.trim() || 'General', body: draftBody });
        await load();
        toast({ body: 'Article updated' });
      } else {
        await api.createKnowledge({ title, category: draftCategory.trim() || 'General', body: draftBody });
        await load();
        toast({ body: 'Article created' });
      }
      setEditorOpen(false);
    } catch (err) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ccx-templates ccx-page">
      <div className="ccx-page__header" data-testid="ccx-templates-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Knowledge Base</h1>
          <p className="ccx-page__desc">Articles the AI and agents answer from.</p>
        </div>
      </div>
    <div className="ccx-channels__toolbar">
      <Button
        label="New article"
        variant="primary"
        onClick={() => {
          setEditingId(null);
          setDraftTitle('');
          setDraftCategory('General');
          setDraftBody('');
          setEditorOpen(true);
        }}
        data-testid="knowledge-new"
      />
      <div className="ccx-channels__toolbar-end">
        <div className="ccx-channels__search">
          <input placeholder="Search articles" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="knowledge-search" />
        </div>
      </div>
    </div>

    {grouped.length === 0 ? (
      <div className="ccx-channels__state" data-testid="knowledge-empty">
        {search ? 'No articles match your search.' : 'No articles yet.'}
      </div>
    ) : (
      <div data-testid="knowledge-list">
        {grouped.map(([category, items]) => (
          <div className="ccx-templates__group" key={category}>
            <div className="ccx-templates__group-head">
              <span className="ccx-templates__group-name">{category}</span>
              <span className="ccx-templates__group-count">{items.length}</span>
            </div>
            <div className="ccx-templates__list">
              {items.map((a) => (
                <div className="ccx-templates__row" key={a.id} data-testid="knowledge-row">
                  <div className="ccx-templates__row-main">
                    <span className="ccx-templates__name">{a.title}</span>
                    <span className="ccx-templates__body-preview">{a.body}</span>
                  </div>
                  <span className="ccx-templates__row-actions">
                    <Button
                      label={`Edit ${a.title}`}
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEditingId(a.id);
                        setDraftTitle(a.title);
                        setDraftCategory(a.category);
                        setDraftBody(a.body);
                        setEditorOpen(true);
                      }}
                      data-testid={`knowledge-edit-${a.id}`}
                    />
                    <Button label={`Delete ${a.title}`} variant="ghost" size="sm" onClick={() => setDeleting(a)} data-testid={`knowledge-delete-${a.id}`} />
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
        header={<DialogHeader title={editingId ? 'Edit article' : 'New article'} onOpenChange={setEditorOpen} />}
        content={
          <LayoutContent>
            <div className="ccx-templates__editor">
              <div className="ccx-templates__editor-row">
                <TextInput label="Title" value={draftTitle} onChange={setDraftTitle} data-testid="knowledge-title-input" />
                <TextInput label="Category" value={draftCategory} onChange={setDraftCategory} data-testid="knowledge-category-input" />
              </div>
              <div className="ccx-templates__field">
                <span className="ccx-templates__field-label">Content</span>
                <TextArea label="" value={draftBody} onChange={(v) => setDraftBody(v)} data-testid="knowledge-body-input" />
              </div>
              <div className="ccx-channels__cred-actions">
                <Button label="Cancel" variant="ghost" onClick={() => setEditorOpen(false)} />
                <Button label={editingId ? 'Save' : 'Create'} variant="primary" isDisabled={saving} onClick={() => void save()} data-testid="knowledge-save" />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>

    <Dialog isOpen={deleting != null} onOpenChange={(o) => !o && setDeleting(null)}>
      <Layout
        header={<DialogHeader title={`Delete ${deleting?.title ?? 'article'}?`} onOpenChange={() => setDeleting(null)} />}
        content={
          <LayoutContent>
            <div className="ccx-channels__dialog-body">
              <p className="ccx-channels__cred-desc">This removes the article from the knowledge base.</p>
              <div className="ccx-channels__cred-actions">
                <Button label="Cancel" variant="ghost" onClick={() => setDeleting(null)} data-testid="knowledge-delete-confirm-cancel" />
                <Button
                  label="Delete"
                  variant="destructive"
                  onClick={async () => {
                    if (!deleting) return;
                    try {
                      await api.deleteKnowledge(deleting.id);
                      toast({ body: `${deleting.title} deleted` });
                    } catch (err) {
                      toast({ body: err instanceof Error ? err.message : 'Delete failed', type: 'error' });
                    }
                    setDeleting(null);
                    await load();
                  }}
                  data-testid="knowledge-delete-confirm"
                />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>
  </div>
  );
}
