/**
 * AI Settings (AllPost Engagement parity).
 *
 * Controls which AI features run automatically on incoming conversations:
 * auto-label classification, sentiment analysis, spam detection, and hate
 * speech detection (with an action for flagged messages). Persisted per
 * workspace in workspace settings; the AI reply assistant and future
 * pipeline respect them. AI runs when the server has OPENAI_API_KEY set —
 * the dialog notes this honestly.
 */
import { useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogHeader,
  Layout,
  LayoutContent,
  useToast,
} from '@astryxdesign/core';
import { api } from './api';
import '../shell/pages/pages.css';

export interface AiSettings {
  autoLabel: boolean;
  sentiment: boolean;
  spam: boolean;
  hateSpeech: boolean;
  hateAction: 'flag' | 'auto-reply' | 'ignore';
}

const DEFAULTS: AiSettings = {
  autoLabel: true,
  sentiment: true,
  spam: true,
  hateSpeech: true,
  hateAction: 'flag',
};

const TOGGLES: { key: 'autoLabel' | 'sentiment' | 'spam' | 'hateSpeech'; label: string; desc: string }[] = [
  { key: 'autoLabel', label: 'Auto-label classification', desc: 'Tag each incoming message as a question, complaint, praise, lead, or other.' },
  { key: 'sentiment', label: 'Sentiment analysis', desc: 'Rate each incoming message as positive, neutral, or negative, so you can filter conversations by mood.' },
  { key: 'spam', label: 'Spam detection', desc: "Mark conversations that look like spam and dim them in the list." },
  { key: 'hateSpeech', label: 'Hate speech detection', desc: 'Spot harmful, threatening, or abusive messages and handle them as set below.' },
];

export function AiSettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const toast = useToast();
  const [settings, setSettings] = useState<AiSettings>(DEFAULTS);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    void (async () => {
      try {
        const s = await api.workspaceSettings();
        setSettings({ ...DEFAULTS, ...((s['ai.settings'] ?? {}) as Partial<AiSettings>) });
      } catch {
        setSettings(DEFAULTS);
      } finally {
        setLoading(false);
      }
    })();
  }, [open]);

  const save = async () => {
    setSaving(true);
    try {
      await api.updateWorkspaceSettings({ 'ai.settings': settings });
      toast({ body: 'AI settings saved' });
      onOpenChange(false);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog isOpen={open} onOpenChange={onOpenChange} width={460}>
      <Layout
        header={<DialogHeader title="AI Settings" onOpenChange={() => onOpenChange(false)} />}
        content={
          <LayoutContent>
            <div className="ccx-aisettings" data-testid="ai-settings-dialog">
              <p className="ccx-channels__cred-desc">Control which AI features run automatically on incoming conversations.</p>
              {loading ? (
                <div className="ccx-channels__state">Loading…</div>
              ) : (
                <>
                  {TOGGLES.map((t) => (
                    <label className="ccx-notifications__pref" key={t.key} data-testid={`ai-setting-${t.key}`}>
                      <input
                        type="checkbox"
                        checked={settings[t.key]}
                        onChange={(e) => setSettings((prev) => ({ ...prev, [t.key]: e.target.checked }))}
                      />
                      <span className="ccx-notifications__pref-text">
                        <strong>{t.label}</strong>
                        <span>{t.desc}</span>
                      </span>
                    </label>
                  ))}
                  <div className="ccx-aisettings__action" data-testid="ai-setting-hate-action">
                    <span className="ccx-notifications__pref-text">
                      <strong>On hate speech</strong>
                    </span>
                    <select
                      className="ccx-templates__wa-select"
                      value={settings.hateAction}
                      onChange={(e) => setSettings((prev) => ({ ...prev, hateAction: e.target.value as AiSettings['hateAction'] }))}
                    >
                      <option value="flag">Flag for review</option>
                      <option value="auto-reply">Auto-reply with template</option>
                      <option value="ignore">Ignore</option>
                    </select>
                  </div>
                  <p className="ccx-channels__cred-desc ccx-aisettings__note">
                    AI features run when OPENAI_API_KEY is configured on the server. Brand Voice shapes reply suggestions — set it up in Manage → Brand Voice.
                  </p>
                </>
              )}
              <div className="ccx-channels__cred-actions">
                <Button label="Cancel" variant="ghost" onClick={() => onOpenChange(false)} />
                <Button label="Save" variant="primary" isDisabled={saving} onClick={() => void save()} data-testid="ai-settings-save" />
              </div>
            </div>
          </LayoutContent>
        }
      />
    </Dialog>
  );
}
