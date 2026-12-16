/** Normalize stored/discovered location strings: drop repeated segments
 *  (e.g. ip-api returns city=Lagos, regionName=Lagos -> "Lagos, Nigeria"). */
export function formatLocation(location: string | null | undefined): string {
  const raw = String(location ?? '').trim();
  if (!raw) return '';
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    if (!out.some((prev) => prev.toLowerCase() === part.toLowerCase())) out.push(part);
  }
  return out.join(', ');
}
