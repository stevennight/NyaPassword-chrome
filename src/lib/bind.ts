// Manual autofill for login items not yet bound to the current site, and
// optional binding of that site (`domain` or `host`) after user confirmation.

export type BindMatch = 'domain' | 'host';

export interface UrlLike {
  id: string;
  url: string;
  match: string;
  [extra: string]: unknown;
}

/** Validates a requested binding match mode from an extension page. */
export function parseBindMatch(v: unknown): BindMatch | null {
  return v === 'domain' || v === 'host' ? v : null;
}

/** Extracts the normalized http(s) origin of a URL, or null for non-web URLs. */
export function webOrigin(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Whether a web URL is encrypted (https) or loopback. */
export function isSecureWebOrigin(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

/**
 * Whether `domain` matching differs from `host` matching for `url`.
 * IP addresses and single-label hostnames (`localhost`, `nas`) only ever match
 * themselves in `npw-match`, so offering a domain-vs-host toggle would mislead.
 */
export function supportsDomainBind(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const h = u.hostname;
    if (!h || !h.includes('.')) return false;
    if (h.startsWith('[') || h.includes(':')) return false;
    if (/^\d+(?:\.\d+){3}$/.test(h)) return false;
    return true;
  } catch {
    return false;
  }
}

/** Default binding mode for `url`: `domain` for regular domains, `host` for IPs / single-label hosts. */
export function defaultBindMatch(url: string): BindMatch {
  return supportsDomainBind(url) ? 'domain' : 'host';
}

/** Whether an item may be filled manually when not yet bound to the current site. */
export function canManualFill(item: { template?: string; deleted?: boolean }): boolean {
  return item.template === 'login' && !item.deleted;
}

/** Whether an item may have a new website URL bound to it. */
export function canBindSite(item: { template?: string; deleted?: boolean; read_only?: boolean }): boolean {
  return canManualFill(item) && !item.read_only;
}

/**
 * Appends `url`'s normalized origin (with `match`: `'domain'` or `'host'`) to
 * an item's URL list, unless an entry with the same normalized origin and match
 * mode already exists.
 */
export function addBoundUrl<T extends UrlLike>(
  urls: readonly T[] | undefined,
  url: string,
  match: BindMatch,
  newId: () => string,
): { urls: UrlLike[]; added: boolean } {
  const origin = webOrigin(url);
  if (!origin) throw { code: 'invalid', message: '只能绑定 http 或 https 网站' };
  const list: UrlLike[] = [...(urls ?? [])];
  const exists = list.some((u) => webOrigin(u.url) === origin && (u.match || 'domain') === match);
  if (exists) return { urls: list, added: false };
  list.push({ id: newId(), url: origin, match });
  return { urls: list, added: true };
}

/**
 * Frames of a tab that a manual fill from the popup may target for an item
 * not yet bound to the site: only web frames on the same registrable site as
 * the tab's top page, never third-party / cross-site iframes.
 */
export function sameSiteFrames(
  frames: readonly { frameId: number; url: string }[],
  tabUrl: string,
  siteOf: (url: string) => string,
): number[] {
  if (!webOrigin(tabUrl)) return [];
  const topSite = siteOf(tabUrl);
  return frames.filter((f) => !!webOrigin(f.url) && siteOf(f.url) === topSite).map((f) => f.frameId);
}
