// ConvoCX app shell — SEO document-meta hook (CON-853).
// Updates the browser tab title and the description meta on route change so
// every FR-12.5 app page carries a unique, meaningful title + description.

import { useEffect } from 'react';
import { brandName, isAllPostBundleHost } from '../brand/hostMode';

function defaultTitle(): string {
  return `${brandName()} — Every customer message in one inbox`;
}

function upsertMeta(attr: 'name' | 'property', key: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

/** Apply the host-appropriate site name to static index.html tags before
 *  React mounts (standalone hosts keep ConvoCX; bundle host shows Co-brand). */
export function applyHostBrandMeta(): void {
  const brand = brandName();
  const bundle = isAllPostBundleHost();
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://app.convocx.com';
  const image = `${origin}/screenshots/${bundle ? 'og-allpost-convocx.png' : 'og-convocx.png'}`;
  document.title = defaultTitle();
  upsertMeta('property', 'og:site_name', brand);
  upsertMeta('property', 'og:title', brand);
  upsertMeta('property', 'og:url', `${origin}/`);
  upsertMeta('property', 'og:image', image);
  upsertMeta('property', 'og:image:alt', `${brand} — unified inbox`);
  upsertMeta('name', 'twitter:title', brand);
  upsertMeta('name', 'twitter:image', image);
  const apple = document.head.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]');
  if (apple) apple.setAttribute('content', brand);
}

/** Set document.title + description + Open Graph tags for a route. */
export function usePageMeta(title: string, description?: string): void {
  useEffect(() => {
    const brand = brandName();
    document.title = title ? `${title} — ${brand}` : defaultTitle();
    if (description) {
      upsertMeta('name', 'description', description);
      upsertMeta('property', 'og:description', description);
      upsertMeta('name', 'twitter:description', description);
    }
    if (title) {
      upsertMeta('property', 'og:title', `${title} — ${brand}`);
      upsertMeta('name', 'twitter:title', `${title} — ${brand}`);
    }
  }, [title, description]);
}