/**
 * WhatsApp template helpers shared by the thread composer and the
 * new-conversation dialog: which {{n}} body variables a template needs,
 * and how to build the Cloud API `components` payload from entered values.
 */

export interface WaTemplateLike {
  name: string;
  language?: string;
  status?: string;
  components?: Array<Record<string, unknown>>;
}

/** Highest {{n}} placeholder index in the template's BODY component. */
export function templateVarCount(tpl: WaTemplateLike | null | undefined): number {
  if (!tpl?.components) return 0;
  let max = 0;
  for (const c of tpl.components) {
    const type = String(c.type ?? '').toUpperCase();
    if (type !== 'BODY') continue;
    const text = String(c.text ?? '');
    for (const m of text.matchAll(/\{\{(\d+)\}\}/g)) {
      max = Math.max(max, Number(m[1]));
    }
  }
  return max;
}

/** Build Cloud API template components from 1-based variable values. */
export function buildTemplateComponents(
  tpl: WaTemplateLike | null | undefined,
  values: Record<number, string>,
): Array<Record<string, unknown>> | undefined {
  const count = templateVarCount(tpl);
  if (count === 0) return undefined;
  return [
    {
      type: 'body',
      parameters: Array.from({ length: count }, (_, i) => ({ type: 'text', text: values[i + 1]?.trim() || '—' })),
    },
  ];
}

/** Approved templates first (Meta only sends APPROVED outside the window). */
export function approvedTemplates<T extends WaTemplateLike>(templates: T[]): T[] {
  const approved = templates.filter((t) => !t.status || t.status.toUpperCase() === 'APPROVED');
  return approved.length > 0 ? approved : templates;
}
