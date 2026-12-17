/**
 * Brand Voice (AllPost parity).
 *
 * Identity (business name / mission / industry / personality), Audience &
 * Topics (tag inputs), Tone & Style (formality / playfulness / technical
 * depth sliders). Persisted per workspace; the AI reply assistant uses it
 * as its system prompt, and "Autocomplete with AI" fills the profile when
 * the server has OPENAI_API_KEY configured.
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, TextArea, TextInput, useToast } from '@astryxdesign/core';
import { api } from '../../inbox/api';
import './pages.css';

interface BrandVoice {
  businessName?: string;
  mission?: string;
  industry?: string;
  personality?: string;
  targetAudience: string[];
  preferredTopics: string[];
  topicsToAvoid: string[];
  wordsToAvoid: string[];
  preferredCtas: string[];
  exampleResponses: string[];
  toneFormality: number;
  tonePlayfulness: number;
  toneDepth: number;
  emojiUsage: string;
  hashtagStrategy: string;
}

const DEFAULTS: BrandVoice = {
  businessName: '',
  mission: '',
  industry: '',
  personality: '',
  targetAudience: [],
  preferredTopics: [],
  topicsToAvoid: [],
  wordsToAvoid: [],
  preferredCtas: [],
  exampleResponses: [''],
  toneFormality: 5,
  tonePlayfulness: 5,
  toneDepth: 5,
  emojiUsage: 'Rare',
  hashtagStrategy: 'Generic',
};

const SLIDERS: { key: 'toneFormality' | 'tonePlayfulness' | 'toneDepth'; label: string; hint: string }[] = [
  { key: 'toneFormality', label: 'Formality', hint: 'How professional and structured should your tone be?' },
  { key: 'tonePlayfulness', label: 'Playfulness', hint: 'How fun, witty, or lighthearted should content feel?' },
  { key: 'toneDepth', label: 'Technical Depth', hint: 'How much jargon and detail should replies include?' },
];

const toneLabel = (v: number): string => (v <= 3 ? 'Low' : v <= 7 ? 'Moderate' : 'High');

function TagInput({ label, placeholder, tags, onChange, testId }: {
  label: string;
  placeholder: string;
  tags: string[];
  onChange: (tags: string[]) => void;
  testId: string;
}) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const v = draft.trim();
    if (v && !tags.includes(v)) onChange([...tags, v]);
    setDraft('');
  };
  return (
    <div className="ccx-brandvoice__field">
      <span className="ccx-templates__field-label">{label}</span>
      <input
        className="ccx-api__name-input"
        placeholder={placeholder}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add();
          }
        }}
        data-testid={testId}
      />
      {tags.length > 0 && (
        <span className="ccx-brandvoice__tags" data-testid={`${testId}-chips`}>
          {tags.map((t) => (
            <button
              key={t}
              type="button"
              className="ccx-templates__token-chip"
              onClick={() => onChange(tags.filter((x) => x !== t))}
              aria-label={`Remove ${t}`}
            >
              {t} ×
            </button>
          ))}
        </span>
      )}
    </div>
  );
}

export interface BrandVoicePageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
  /** Render without the standalone page heading (AI hub tab content). */
  embedded?: boolean;
}

export function BrandVoicePage({ embedded = false }: BrandVoicePageProps) {
  const toast = useToast();
  const [voice, setVoice] = useState<BrandVoice>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [autocompleting, setAutocompleting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [testPrompt, setTestPrompt] = useState('');
  const [testOutput, setTestOutput] = useState('');
  const [testing, setTesting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const settings = await api.workspaceSettings();
      const bv = (settings.brandvoice ?? {}) as Partial<BrandVoice> & { examplePosts?: string[] };
      const examples = bv.exampleResponses ?? bv.examplePosts;
      setVoice({
        ...DEFAULTS, ...bv,
        targetAudience: bv.targetAudience ?? [],
        preferredTopics: bv.preferredTopics ?? [],
        topicsToAvoid: bv.topicsToAvoid ?? [],
        wordsToAvoid: bv.wordsToAvoid ?? [],
        preferredCtas: bv.preferredCtas ?? [],
        exampleResponses: examples?.length ? examples : [''],
      });
      setDirty(false);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Failed to load brand voice', type: 'error' });
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patch = (p: Partial<BrandVoice>) => {
    setVoice((prev) => ({ ...prev, ...p }));
    setDirty(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      await api.updateWorkspaceSettings({ brandvoice: { ...voice, examplePosts: voice.exampleResponses } });
      toast({ body: 'Brand voice saved — AI replies now use it' });
      setDirty(false);
    } catch (err: unknown) {
      toast({ body: err instanceof Error ? err.message : 'Save failed', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const runTest = async () => {
    setTesting(true);
    setTestOutput('');
    try {
      const { text } = await api.brandVoiceTest({ prompt: testPrompt.trim() || 'Write a friendly check-in message to a customer.' });
      setTestOutput(text);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Generation failed';
      toast({ body: /OPENAI_API_KEY|AI_NOT_CONFIGURED/i.test(msg) ? 'AI generation needs OPENAI_API_KEY on the server' : msg, type: 'error' });
    } finally {
      setTesting(false);
    }
  };

  const autocomplete = async () => {
    setAutocompleting(true);
    try {
      const fill = await api.brandVoiceAutocomplete({
        businessName: voice.businessName,
        industry: voice.industry,
        mission: voice.mission,
      });
      patch({
        mission: fill.mission || voice.mission,
        personality: fill.personality || voice.personality,
        targetAudience: fill.targetAudience && !voice.targetAudience.length ? [fill.targetAudience] : voice.targetAudience,
      });
      toast({ body: 'Profile drafted by AI — review and save' });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Autocomplete failed';
      toast({ body: /OPENAI_API_KEY|AI_NOT_CONFIGURED/i.test(msg) ? 'AI autocomplete needs OPENAI_API_KEY on the server' : msg, type: 'error' });
    } finally {
      setAutocompleting(false);
    }
  };

  return (
    <div className={embedded ? 'ccx-brandvoice__panel' : 'ccx-templates ccx-page'}>
      {!embedded && (
        <div className="ccx-page__header" data-testid="ccx-templates-page-header">
          <div className="ccx-page__title-wrap">
            <h1 className="ccx-page__title">Brand Voice</h1>
            <p className="ccx-page__desc">Example responses and tone the AI follows when drafting replies.</p>
          </div>
        </div>
      )}
    {loading ? (
      <div className="ccx-channels__state" data-testid="brandvoice-loading">Loading brand voice…</div>
    ) : (
      <>
        <section className="ccx-brandvoice__section" data-testid="brandvoice-identity">
          <h2 className="ccx-templates__wa-title">Identity</h2>
          <div className="ccx-brandvoice__field">
            <span className="ccx-templates__field-label">Business Name</span>
            <TextInput autoComplete="off" label="" placeholder="e.g. Acme Corp" value={voice.businessName ?? ''} onChange={(v) => patch({ businessName: v })} data-testid="brandvoice-name" />
          </div>
          <div className="ccx-brandvoice__field">
            <span className="ccx-templates__field-label">Mission</span>
            <TextArea label="" placeholder="What does your business do and why?" value={voice.mission ?? ''} onChange={(v) => patch({ mission: v })} data-testid="brandvoice-mission" />
          </div>
          <div className="ccx-brandvoice__field">
            <span className="ccx-templates__field-label">Industry</span>
            <TextInput autoComplete="off" label="" placeholder="e.g. SaaS, Fashion, Healthcare" value={voice.industry ?? ''} onChange={(v) => patch({ industry: v })} data-testid="brandvoice-industry" />
          </div>
          <div className="ccx-brandvoice__field">
            <span className="ccx-templates__field-label">Personality</span>
            <TextArea label="" placeholder="Describe your brand as if it were a person" value={voice.personality ?? ''} onChange={(v) => patch({ personality: v })} data-testid="brandvoice-personality" />
          </div>
        </section>

        <section className="ccx-brandvoice__section" data-testid="brandvoice-audience">
          <h2 className="ccx-templates__wa-title">Audience &amp; Topics</h2>
          <TagInput label="Target Audience" placeholder="Add audience segment and press Enter" tags={voice.targetAudience} onChange={(tags) => patch({ targetAudience: tags })} testId="brandvoice-audience" />
          <TagInput label="Preferred Topics" placeholder="Add topic and press Enter" tags={voice.preferredTopics} onChange={(tags) => patch({ preferredTopics: tags })} testId="brandvoice-topics" />
          <TagInput label="Topics to Avoid" placeholder="Add topic to avoid and press Enter" tags={voice.topicsToAvoid} onChange={(tags) => patch({ topicsToAvoid: tags })} testId="brandvoice-avoid" />
        </section>

        <section className="ccx-brandvoice__section" data-testid="brandvoice-tone">
          <h2 className="ccx-templates__wa-title">Tone &amp; Style</h2>
          {SLIDERS.map((s) => (
            <div className="ccx-brandvoice__field" key={s.key}>
              <span className="ccx-templates__field-label">{s.label}</span>
              <span className="ccx-channels__cred-desc">{s.hint}</span>
              <input
                type="range"
                min={0}
                max={10}
                value={voice[s.key]}
                onChange={(e) => patch({ [s.key]: Number(e.target.value) } as Partial<BrandVoice>)}
                className="ccx-brandvoice__slider"
                data-testid={`brandvoice-${s.key}`}
              />
              <span className="ccx-brandvoice__slider-value">{toneLabel(voice[s.key])}</span>
            </div>
          ))}
        </section>

        <section className="ccx-brandvoice__section" data-testid="brandvoice-style2">
          <label className="ccx-brandvoice__field" data-testid="brandvoice-emoji">
            <span className="ccx-templates__field-label">Emoji Usage</span>
            <select className="ccx-templates__wa-select" value={voice.emojiUsage} onChange={(e) => patch({ emojiUsage: e.target.value })}>
              {['Rare', 'Occasional', 'Frequent'].map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
          <label className="ccx-brandvoice__field" data-testid="brandvoice-hashtag">
            <span className="ccx-templates__field-label">Hashtag Strategy</span>
            <select className="ccx-templates__wa-select" value={voice.hashtagStrategy} onChange={(e) => patch({ hashtagStrategy: e.target.value })}>
              {['Generic', 'Branded', 'Trending', 'None'].map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
          <TagInput label="Words to Avoid" placeholder="Add word and press Enter" tags={voice.wordsToAvoid} onChange={(tags) => patch({ wordsToAvoid: tags })} testId="brandvoice-avoidwords" />
          <TagInput label="Preferred CTAs" placeholder="Add CTA and press Enter" tags={voice.preferredCtas} onChange={(tags) => patch({ preferredCtas: tags })} testId="brandvoice-ctas" />
        </section>

        <section className="ccx-brandvoice__section" data-testid="brandvoice-examples">
          <h2 className="ccx-templates__wa-title">Example Responses</h2>
          <p className="ccx-channels__cred-desc">Paste real customer responses that represent your ideal reply voice.</p>
          {voice.exampleResponses.map((post, i) => (
            <div className="ccx-brandvoice__example" key={i} data-testid={`brandvoice-example-${i}`}>
              <div className="ccx-brandvoice__example-head">
                <span className="ccx-templates__field-label">Example Response {i + 1}</span>
                <button
                  type="button"
                  aria-label={`Delete example ${i + 1}`}
                  onClick={() => patch({ exampleResponses: voice.exampleResponses.filter((_, j) => j !== i) })}
                  data-testid={`brandvoice-example-delete-${i}`}
                >
                  🗑
                </button>
              </div>
              <TextArea
                label=""
                value={post}
                onChange={(v) => patch({ exampleResponses: voice.exampleResponses.map((p, j) => (j === i ? v : p)) })}
              />
            </div>
          ))}
          <Button
            label="Add Example Response"
            variant="ghost"
            onClick={() => patch({ exampleResponses: [...voice.exampleResponses, ''] })}
            data-testid="brandvoice-example-add"
          />
        </section>

        <section className="ccx-brandvoice__section" data-testid="brandvoice-test">
          <h2 className="ccx-templates__wa-title">Test Your Brand Voice</h2>
          <p className="ccx-channels__cred-desc">Try generating content to see how your brand voice settings affect the output. Make sure you have saved your settings before testing.</p>
          <div className="ccx-brandvoice__test-row">
            <input
              className="ccx-api__name-input"
              placeholder="Ask AI to write a sample message…"
              value={testPrompt}
              onChange={(e) => setTestPrompt(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void runTest(); } }}
              data-testid="brandvoice-test-prompt"
            />
            <Button label={testing ? 'Writing…' : 'Write'} variant="primary" isDisabled={testing} onClick={() => void runTest()} data-testid="brandvoice-test-run" />
          </div>
          {testOutput && (
            <div className="ccx-brandvoice__test-output" data-testid="brandvoice-test-output">{testOutput}</div>
          )}
        </section>

        <div className="ccx-brandvoice__footer">
          <div className="ccx-brandvoice__footer-left">
            <Button label="Save" variant="primary" isDisabled={saving || !dirty} onClick={() => void save()} data-testid="brandvoice-save" />
            <Button label="Reset" variant="ghost" onClick={() => void load()} data-testid="brandvoice-reset" />
          </div>
          <Button
            label={autocompleting ? 'Drafting…' : 'Autocomplete with AI'}
            variant="ghost"
            className="ccx-brandvoice__autocomplete"
            isDisabled={autocompleting || !voice.businessName}
            onClick={() => void autocomplete()}
            data-testid="brandvoice-autocomplete"
          />
        </div>
      </>
    )}
  </div>
  );
}
