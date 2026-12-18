/*
 * Reads a Twitch clip link out of what a viewer typed (e.g. "!clipreq https://clips.twitch.tv/SomeSlug-abc123 lol").
 * Only Twitch clip links are accepted; videos (VODs), channels and other sites are refused.
 */

export interface TwitchClipLink {
  /** The clip's id ("slug"), as Twitch uses it in its API. */
  slug: string;
  /** The channel named in the link (twitch.tv/<channel>/clip/...), when the link has one. Never trusted for rules. */
  channel?: string;
}

/** Old slugs are CamelCase words, newer ones add "-" and a random tail. */
const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{2,99}$/;
const CHANNEL = /^[A-Za-z0-9_]{1,25}$/;

const CLIP_HOSTS = new Set(['clips.twitch.tv', 'www.clips.twitch.tv']);
const SITE_HOSTS = new Set(['twitch.tv', 'www.twitch.tv', 'm.twitch.tv', 'go.twitch.tv']);
/** Paths on clips.twitch.tv that are pages, not clips. */
const NOT_SLUGS = new Set(['embed', 'create', 'api', 'login', 'clips']);

function toUrl(token: string): URL | null {
  const cleaned = token.replace(/^[<("'[]+|[>)"',.!?\]]+$/g, '');
  if (!cleaned) return null;
  const withScheme = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  try {
    const url = new URL(withScheme);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

function clean(slug: string | null | undefined): string | null {
  const value = (slug ?? '').trim();
  return SLUG.test(value) && !NOT_SLUGS.has(value.toLowerCase()) ? value : null;
}

/** The clip in a single URL, or null when it is not a Twitch clip link. */
export function parseTwitchClipUrl(token: string): TwitchClipLink | null {
  const url = toUrl(token);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);

  if (CLIP_HOSTS.has(host)) {
    // clips.twitch.tv/embed?clip=<slug>
    if (parts[0]?.toLowerCase() === 'embed') {
      const slug = clean(url.searchParams.get('clip'));
      return slug ? { slug } : null;
    }
    if (parts.length !== 1) return null;
    const slug = clean(parts[0]);
    return slug ? { slug } : null;
  }

  if (SITE_HOSTS.has(host)) {
    // twitch.tv/<channel>/clip/<slug>
    if (parts.length === 3 && parts[1].toLowerCase() === 'clip' && CHANNEL.test(parts[0])) {
      const slug = clean(parts[2]);
      return slug ? { slug, channel: parts[0].toLowerCase() } : null;
    }
    // m.twitch.tv/clip/<slug>
    if (parts.length === 2 && parts[0].toLowerCase() === 'clip') {
      const slug = clean(parts[1]);
      return slug ? { slug } : null;
    }
  }
  return null;
}

/** The first Twitch clip link in the text, or null when there is none. */
export function parseTwitchClipLink(text: string | null | undefined): TwitchClipLink | null {
  for (const token of (text ?? '').trim().split(/\s+/)) {
    if (!token) continue;
    const link = parseTwitchClipUrl(token);
    if (link) return link;
  }
  return null;
}

/** The clip's normal page (log lines and the "open" button in the queue). */
export function twitchClipUrl(slug: string): string {
  return `https://clips.twitch.tv/${encodeURIComponent(slug)}`;
}
