import type { ChatOverlayPlatformIconMode, ChatOverlayPlatformSettings, ChatPlatform, TikTokEventKind } from '../rpc/contracts';

/** What a merged chat line needs for the platform helpers below. */
export interface PlatformLine {
  platform?: ChatPlatform | string;
  sentAtMs?: number;
}

export function platformOf(line: PlatformLine | null | undefined): ChatPlatform {
  return line?.platform === 'tiktok' ? 'tiktok' : 'twitch';
}

export interface LivePlatforms {
  twitch: boolean;
  tiktok: boolean;
}

/**
 * Whether the small Twitch / TikTok icons are drawn.
 * auto: only when the chat really is mixed, i.e. both platforms are connected, or lines from both are on
 * screen (the editor's sample chat, or a TikTok LIVE that just ended while its lines are still showing).
 * A Twitch-only streamer therefore never sees an icon unless they turn it on.
 */
export function platformIconsVisible(
  mode: ChatOverlayPlatformIconMode,
  live: LivePlatforms,
  lines: readonly PlatformLine[],
): boolean {
  if (mode === 'never') return false;
  if (mode === 'always') return true;
  if (live.twitch && live.tiktok) return true;
  let twitch = false;
  let tiktok = false;
  for (const line of lines) {
    if (platformOf(line) === 'tiktok') tiktok = true;
    else twitch = true;
    if (twitch && tiktok) return true;
  }
  return false;
}

/** How far back a late line may be slotted in; anything older just goes to the end. */
const REORDER_WINDOW_MS = 30_000;

/**
 * Adds a line to a merged chat in send-time order. Twitch and TikTok lines travel different networks, so a
 * TikTok line can arrive a moment after a Twitch line that was sent later. Lines without a send time, and
 * lines much older than the newest one, are appended (the order they arrived in), so nothing jumps far up.
 */
export function insertByTime<T extends PlatformLine>(list: readonly T[], line: T): T[] {
  const at = line.sentAtMs;
  if (typeof at !== 'number' || !Number.isFinite(at) || list.length === 0) return [...list, line];
  const last = list[list.length - 1];
  if (typeof last.sentAtMs !== 'number' || last.sentAtMs <= at) return [...list, line];
  if (last.sentAtMs - at > REORDER_WINDOW_MS) return [...list, line];
  let index = list.length;
  while (index > 0) {
    const previous = list[index - 1].sentAtMs;
    if (typeof previous !== 'number' || previous <= at) break;
    index--;
  }
  return [...list.slice(0, index), line, ...list.slice(index)];
}

/** The line shown for a TikTok event, in the overlay's language. */
export function tiktokEventText(
  kind: TikTokEventKind,
  options: { count?: number; label?: string; lang: 'en' | 'ar' },
): string {
  const count = Math.max(1, Math.round(options.count ?? 1));
  const label = options.label?.trim();
  if (options.lang === 'ar') {
    // The gift name (often Latin) and the "×5" are isolated so they keep their place in the Arabic sentence
    const times = count > 1 ? ` \u2066×${count}\u2069` : '';
    switch (kind) {
      case 'gift':
        return `أرسل ${label ? `«\u2068${label}\u2069»` : 'هدية'}${times}`;
      case 'follow':
        return 'تابع الحساب';
      case 'like':
        // "×N" avoids Arabic number agreement (3 إعجابات, 11 إعجابًا) and matches the gift line
        return count > 1 ? `أرسل إعجابات${times}` : 'أرسل إعجابًا';
      case 'join':
        return 'انضم إلى البث';
    }
  }
  switch (kind) {
    case 'gift':
      return `sent ${label || 'a gift'}${count > 1 ? ` ×${count}` : ''}`;
    case 'follow':
      return 'followed';
    case 'like':
      return count > 1 ? `sent ${count} likes` : 'sent a like';
    case 'join':
      return 'joined';
  }
}

const EVENT_SWITCHES: Record<TikTokEventKind, keyof ChatOverlayPlatformSettings['tiktokEvents']> = {
  gift: 'gifts',
  follow: 'follows',
  like: 'likes',
  join: 'joins',
};

/** The platform switches alone (show TikTok, which TikTok events), for views that apply no other chat filter. */
export function passesPlatformSwitches(
  line: PlatformLine & { eventKind?: TikTokEventKind | string },
  platforms: ChatOverlayPlatformSettings,
): boolean {
  if (platformOf(line) !== 'tiktok') return true;
  if (!platforms.showTikTok) return false;
  if (!line.eventKind) return true;
  const key = EVENT_SWITCHES[line.eventKind as TikTokEventKind];
  return !!key && platforms.tiktokEvents[key];
}
