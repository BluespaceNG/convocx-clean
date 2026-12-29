/**
 * Knowledge Base — shared answers and help-centre content.
 *
 * Article CRUD with categories, persisted server-side per workspace
 * (/api/knowledge). Agent facing: articles become suggested links in AI
 * replies.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DialogHeader,
  Layout,
  LayoutContent,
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

const PencilIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
  </svg>
);
const TrashIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107.837.708l1.773 9.22a2.25 2.25 0 0 1-2.206 2.782H5.37a2.25 2.25 0 0 1-2.206-2.782l1.773-9.22c.155-.601.495-.708.837-.708h12.524Zm0 0a48.972 48.972 0 0 0-.713-2.91m0 0a48.998 48.998 0 0 0-1.609-2.91m0 0H9.368m0 0a48.998 48.998 0 0 0-1.609 2.91m0 0a48.972 48.972 0 0 0-.713 2.91" />
  </svg>
);

const ALLOWED_TAGS = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'H3', 'UL', 'OL', 'LI', 'P', 'BR', 'DIV']);
const DROP_TAGS = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'NOSCRIPT', 'SVG', 'MATH', 'LINK', 'META']);

/** Allowlist HTML sanitizer for article bodies (rich text stored as HTML):
 *  keeps basic formatting tags only, drops dangerous elements with their
 *  contents, unwraps unknown elements, and removes every attribute. */
function sanitizeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  for (const el of Array.from(doc.body.querySelectorAll('*'))) {
    if (DROP_TAGS.has(el.tagName)) {
      el.remove();
      continue;
    }
    if (!ALLOWED_TAGS.has(el.tagName)) {
      el.replaceWith(...Array.from(el.childNodes));
      continue;
    }
    for (const attr of Array.from(el.attributes)) el.removeAttribute(attr.name);
  }
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_COMMENT);
  const comments: ChildNode[] = [];
  while (walker.nextNode()) comments.push(walker.currentNode as ChildNode);
  for (const c of comments) c.parentNode?.removeChild(c);
  return doc.body.innerHTML;
}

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
  const [categoryIsNew, setCategoryIsNew] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const categories = useMemo(() => {
    const set = new Set(articles.map((a) => a.category || 'General'));
    return [...set].sort();
  }, [articles]);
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

  useEffect(() => {
    if (!editorOpen || !bodyRef.current) return;
    const doc = new DOMParser().parseFromString(sanitizeHtml(draftBody), 'text/html');
    const nodes = Array.from(doc.body.childNodes, (n) => document.importNode(n, true));
    bodyRef.current.replaceChildren(...nodes);
  }, [editorOpen, editingId, draftBody]);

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
    const richBody = sanitizeHtml(bodyRef.current?.innerHTML ?? draftBody);
    if (!title || !richBody.trim()) {
      toast({ body: 'Article needs a title and a body', type: 'error' });
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await api.updateKnowledge(editingId, { title, category: draftCategory.trim() || 'General', body: richBody });
        await load();
        toast({ body: 'Article updated' });
      } else {
        await api.createKnowledge({ title, category: draftCategory.trim() || 'General', body: richBody });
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
                    <span className="ccx-templates__body-preview">{a.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}</span>
                  </div>
                  <span className="ccx-templates__row-actions">
                    <Button
                      label={`Edit ${a.title}`}
                      isIconOnly
                      icon={<PencilIcon />}
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEditingId(a.id);
                        setDraftTitle(a.title);
                        setDraftCategory(a.category);
                        setCategoryIsNew(false);
                        setDraftBody(a.body);
                        setEditorOpen(true);
                      }}
                      data-testid={`knowledge-edit-${a.id}`}
                    />
                    <Button label={`Delete ${a.title}`} isIconOnly icon={<TrashIcon />} variant="ghost" size="sm" onClick={() => setDeleting(a)} data-testid={`knowledge-delete-${a.id}`} />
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
                <TextInput autoComplete="off" label="Title" value={draftTitle} onChange={setDraftTitle} data-testid="knowledge-title-input" />
                <label className="ccx-templates__field">
                  <span className="ccx-templates__field-label">Category</span>
                  <select
                    className="ccx-templates__wa-select"
                    value={categoryIsNew ? '__new__' : draftCategory}
                    onChange={(e) => {
                      if (e.target.value === '__new__') {
                        setCategoryIsNew(true);
                        setDraftCategory('');
                      } else {
                        setCategoryIsNew(false);
                        setDraftCategory(e.target.value);
                      }
                    }}
                    data-testid="knowledge-category-input"
                  >
                    {categories.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                    <option value="__new__">＋ New category…</option>
                  </select>
                </label>
              </div>
              {categoryIsNew && (
                <TextInput autoComplete="off" label="New category name" value={draftCategory} onChange={setDraftCategory} data-testid="knowledge-category-new" />
              )}
              <div className="ccx-templates__field">
                <span className="ccx-templates__field-label">Content</span>
                <div className="ccx-kb__toolbar">
                  {(['bold', 'italic'] as const).map((cmd) => (
                    <button
                      key={cmd}
                      type="button"
                      className="ccx-kb__tool"
                      onMouseDown={(e) => { e.preventDefault(); document.execCommand(cmd); }}
                      data-testid={`knowledge-fmt-${cmd}`}
                    >
                      {cmd}
                    </button>
                  ))}
                  <button type="button" className="ccx-kb__tool" onMouseDown={(e) => { e.preventDefault(); document.execCommand('formatBlock', false, 'H3'); }} data-testid="knowledge-fmt-h3">Heading</button>
                  <button type="button" className="ccx-kb__tool" onMouseDown={(e) => { e.preventDefault(); document.execCommand('insertUnorderedList'); }} data-testid="knowledge-fmt-list">List</button>
                </div>
                <div
                  ref={bodyRef}
                  className="ccx-kb__editor"
                  contentEditable
                  suppressContentEditableWarning
                  data-testid="knowledge-body-input"
                />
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
