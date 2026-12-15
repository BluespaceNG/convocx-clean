/**
 * Tags & Labels — conversation organisation manager (AllPost parity).
 *
 * Full CRUD over /api/labels: colour-chip list, create/edit with a palette
 * picker, usage counts per label, and delete with confirm. Colours come
 * from the label record itself (operator-chosen), neutral chrome from
 * brand.json tokens.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Dialog, DialogHeader, Layout, LayoutContent, TextInput, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import type { Label } from '../../inbox/types';
import './pages.css';

const stroke = (children: React.ReactNode, size = 20) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {children}
  </svg>
);

const PlusIcon = () => stroke(<path d="M12 4.5v15m7.5-7.5h-15" />);
const PencilIcon = () => stroke(<path d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" />);
const TrashIcon = () => stroke(<path d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />);
const SearchIcon = () => stroke(<path d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />);

/** The palette AllPost's label picker offers (token-hexed presets). */
const PALETTE = [
  '#f5be00', '#e1306c', '#d9534f', '#eb7d26', '#8a3f06',
  '#2a7f4b', '#00714a', '#0184b1', '#2a79cc', '#33207c',
  '#eb7d26', '#6b6b80', '#3a3a4e', '#131315', '#25d366',
];

export interface LabelsPageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function LabelsPage(_props: LabelsPageProps) {
  const toast = useToast();
  const [labels, setLabels] = useState<Label[]>([]);
  const [loading, setLoading] = useState(true);
  /** AllPost splits the manager: Labels = coloured conversation groups,
   *  Tags = plain keyword chips. One backend table, two tabs. */
  const [tab, setTab] = useState<'label' | 'tag'>('label');
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftColor, setDraftColor] = useState<string>(PALETTE[0]);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<Label | null>(null);
  /** Usage counts come from the inbox's own label usage; we count locally
   *  once per load via the conversations payload when available. */
  const [usage, setUsage] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { labels: rows } = await api.listLabels({ kind: tab });
      setLabels(rows ?? []);
      // Best-effort usage counts from conversations (labels embedded there).
      try {
        const page = await api.listConversations({});
        const conversations = page.data;
        const counts: Record<string, number> = {};
        for (const c of conversations) {
          for (const l of (c as { labels?: { id: string }[] }).labels ?? []) {
            counts[l.id] = (counts[l.id] ?? 0) + 1;
          }
        }
        setUsage(counts);
      } catch {
        setUsage({});
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load labels');
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return labels;
    return labels.filter((l) => l.name.toLowerCase().includes(q));
  }, [labels, search]);

  const openCreate = () => {
    setEditingId(null);
    setDraftName('');
    setDraftColor(tab === 'tag' ? '#6b6b80' : PALETTE[Math.floor(Math.random() * PALETTE.length)]);
    setEditorOpen(true);
  };

  const openEdit = (label: Label) => {
    setEditingId(label.id);
    setDraftName(label.name);
    setDraftColor(label.color);
    setEditorOpen(true);
  };

  const save = async () => {
    const name = draftName.trim();
    if (!name) {
      toast({ body: 'Give the label a name', type: 'error' });
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await api.updateLabel(editingId, { name, color: draftColor, kind: tab });
        toast({ body: 'Label updated' });
      } else {
        await api.createLabel({ name, color: draftColor, kind: tab });
        toast({ body: 'Label created' });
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
      await api.deleteLabel(deleting.id);
      toast({ body: `${deleting.name} deleted` });
      setDeleting(null);
      void load();
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Delete failed', type: 'error' });
      setDeleting(null);
    }
  };

  return (
    <div className="ccx-labels ccx-page">
      <div className="ccx-page__header" data-testid="ccx-labels-page-header">
        <div className="ccx-page__title-wrap">
          <h1 className="ccx-page__title">Tags & Labels</h1>
          <p className="ccx-page__desc">Organise conversations with labels.</p>
        </div>
      </div>
    <div className="ccx-labels__toolbar">
      <div className="ccx-labels__tabs" data-testid="labels-tabs">
        <button type="button" className={tab === 'label' ? 'is-active' : ''} onClick={() => setTab('label')} data-testid="labels-tab-label">Labels</button>
        <button type="button" className={tab === 'tag' ? 'is-active' : ''} onClick={() => setTab('tag')} data-testid="labels-tab-tag">Tags</button>
      </div>
      <p className="ccx-channels__cred-desc" data-testid="labels-kind-explainer" style={{ flexBasis: '100%', margin: '6px 0 0' }}>
        {tab === 'label'
          ? 'Labels are workflow categories for conversations (e.g. VIP, New Order) — coloured chips on inbox rows, used by filters, campaign segments and saved replies.'
          : 'Tags are lightweight keyword markers for free-form grouping. Both attach to conversations the same way; labels are the curated, coloured set teams filter and segment by.'}
      </p>
      <Button
        label={tab === 'tag' ? 'New tag' : 'New label'}
        icon={<PlusIcon />}
        variant="primary"
        onClick={openCreate}
        data-testid="labels-new"
      />
      <div className="ccx-labels__toolbar-end">
        <div className="ccx-channels__search">
          <SearchIcon />
          <input
            placeholder="Search labels"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            data-testid="labels-search"
          />
        </div>
      </div>
    </div>

    {loading ? (
      <div className="ccx-channels__state" data-testid="labels-loading">Loading labels…</div>
    ) : error ? (
      <div className="ccx-channels__state ccx-channels__state--error" data-testid="labels-error">
        {error}
        <Button label="Retry" variant="ghost" onClick={() => void load()} />
      </div>
    ) : visible.length === 0 ? (
      <div className="ccx-channels__state" data-testid="labels-empty">
        {search ? 'No labels match your search.' : 'No labels yet — create your first one.'}
      </div>
    ) : (
      <div className="ccx-labels__list" data-testid="labels-list">
        {visible.map((label) => (
          <div className="ccx-labels__row" key={label.id} data-testid="labels-row">
            <span className="ccx-labels__dot" style={{ background: label.color }} aria-hidden="true" />
            <span className="ccx-labels__name">{label.name}</span>
            <span className="ccx-labels__swatch" style={{ background: label.color }}>
              {label.name.charAt(0).toUpperCase()}
            </span>
            <span className="ccx-labels__usage" title="Conversations using this label">
              {usage[label.id] ?? 0} conversation{((usage[label.id] ?? 0) === 1) ? '' : 's'}
            </span>
            <span className="ccx-labels__row-actions">
              <Button label={`Edit ${label.name}`} isIconOnly variant="ghost" icon={<PencilIcon />} onClick={() => openEdit(label)} data-testid={`labels-edit-${label.id}`} />
              <Button label={`Delete ${label.name}`} isIconOnly variant="ghost" icon={<TrashIcon />} onClick={() => setDeleting(label)} data-testid={`labels-delete-${label.id}`} />
            </span>
          </div>
        ))}
      </div>
    )}

    <Dialog isOpen={editorOpen} onOpenChange={setEditorOpen} width={420}>
      <Layout
        header={<DialogHeader title={editingId ? (tab === 'tag' ? 'Edit tag' : 'Edit label') : tab === 'tag' ? 'New tag' : 'New label'} onOpenChange={setEditorOpen} />}
        content={
          <LayoutContent>
            <div className="ccx-labels__editor">
              <TextInput autoComplete="off" label="Label name" value={draftName} onChange={setDraftName} data-testid="labels-name-input" />
              {tab === 'tag' ? (
                <span className="ccx-channels__cred-desc">Tags are plain keyword chips — no colour, searchable from the queue.</span>
              ) : (
              <>
              <div className="ccx-labels__field-label">Colour</div>
              <div className="ccx-labels__palette" data-testid="labels-palette">
                {PALETTE.map((color, index) => (
                  <button
                    key={color + String(index)}
                    type="button"
                    className={`ccx-labels__swatch-btn${draftColor === color ? ' is-selected' : ''}`}
                    style={{ background: color }}
                    onClick={() => setDraftColor(color)}
                    aria-label={`Colour ${color}`}
                    data-testid={`labels-color-${index}`}
                  />
                ))}
              </div>
              </>
              )}
              <div className="ccx-labels__preview">
                <span className="ccx-labels__dot" style={{ background: draftColor }} />
                <span className="ccx-labels__chip" style={{ background: draftColor }}>
                  {draftName || 'Label preview'}
                </span>
              </div>
              <div className="ccx-channels__cred-actions">
                <Button label="Cancel" variant="ghost" onClick={() => setEditorOpen(false)} />
                <Button label={editingId ? 'Save' : 'Create'} variant="primary" isDisabled={saving} onClick={() => void save()} data-testid="labels-save" />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>

    <Dialog isOpen={deleting != null} onOpenChange={(o) => !o && setDeleting(null)}>
      <Layout
        header={<DialogHeader title={`Delete ${deleting?.name ?? 'label'}?`} onOpenChange={() => setDeleting(null)} />}
        content={
          <LayoutContent>
            <div className="ccx-channels__dialog-body">
              <p className="ccx-channels__cred-desc">
                This removes the label from your workspace. Conversations keep their history.
              </p>
              <div className="ccx-channels__cred-actions">
                <Button label="Cancel" variant="ghost" onClick={() => setDeleting(null)} />
                <Button label="Delete" variant="destructive" onClick={() => void destroy()} data-testid="labels-delete-confirm" />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>
  </div>
  );
}
