import type { ChatPlatform } from '../rpc/contracts';

/*
 * Platform marks, drawn as SVG (glyph paths from Simple Icons, CC0). Each sits on its own solid tile with a
 * thin ring, so it reads on dark and light backgrounds alike, and it is sized in em so it follows whatever
 * badge size the overlay or dock uses.
 */
const TWITCH_GLYPH =
  'M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z';
const TIKTOK_GLYPH =
  'M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z';

export const PLATFORM_NAMES: Record<ChatPlatform, string> = { twitch: 'Twitch', tiktok: 'TikTok' };

export interface PlatformIconProps {
  platform: ChatPlatform;
  /** Extra class for the host page (the overlay uses co-platform, the app uses Tailwind sizes). */
  className?: string;
  /** Size in CSS units; defaults to 1.6em so it matches a badge next to text. */
  size?: string;
  /** Tooltip and accessible name; an empty string makes the icon decorative (next to text that already names the platform). */
  title?: string;
}

export function PlatformIcon({ platform, className, size = '1.6em', title }: PlatformIconProps) {
  const label = title ?? PLATFORM_NAMES[platform];
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true };
  const style = { width: size, height: size, flex: 'none' as const, display: 'inline-block', verticalAlign: 'middle' };
  if (platform === 'tiktok') {
    return (
      <svg className={className} style={style} viewBox="0 0 32 32" {...a11y} data-platform="tiktok">
        {label && <title>{label}</title>}
        <rect x="0.5" y="0.5" width="31" height="31" rx="8" fill="#010101" stroke="rgb(255 255 255 / 0.22)" />
        <g transform="translate(6.6 6.4) scale(0.78)">
          <path d={TIKTOK_GLYPH} fill="#25F4EE" transform="translate(-0.9 -0.7)" />
          <path d={TIKTOK_GLYPH} fill="#FE2C55" transform="translate(0.9 0.7)" />
          <path d={TIKTOK_GLYPH} fill="#FFFFFF" />
        </g>
      </svg>
    );
  }
  return (
    <svg className={className} style={style} viewBox="0 0 32 32" {...a11y} data-platform="twitch">
      {label && <title>{label}</title>}
      <rect x="0.5" y="0.5" width="31" height="31" rx="8" fill="#9146FF" stroke="rgb(255 255 255 / 0.22)" />
      <g transform="translate(6.8 6.6) scale(0.78)">
        <path d={TWITCH_GLYPH} fill="#FFFFFF" />
      </g>
    </svg>
  );
}
