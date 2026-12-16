/**
 * Google Cloud Translation (basic v2, API-key) — platform key configured by
 * the super admin; workspaces just enable it and pick languages. This is
 * Chatwoot's auto-translate pattern: agents and customers each write in
 * their own language.
 */
export async function translateText(
  apiKey: string,
  text: string,
  target: string,
  source?: string,
): Promise<string> {
  const params = new URLSearchParams({ key: apiKey, target, format: 'text' });
  if (source) params.set('source', source);
  params.set('q', text);
  const res = await fetch(`https://translation.googleapis.com/language/translate/v2?${params.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    data?: { translations?: Array<{ translatedText?: string }> };
    error?: { message?: string };
  };
  if (!res.ok || !json.data?.translations?.[0]?.translatedText) {
    throw new Error(json.error?.message || `Translation failed: HTTP ${res.status}`);
  }
  return decodeHtmlEntities(json.data.translations[0].translatedText);
}

export function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}
