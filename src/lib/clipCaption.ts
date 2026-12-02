// How the shoutout clip's caption (the streamer's name line) sits around the clip and what is behind it.
// Pure so the overlay page and the step editor share it, and tests can check it.

/** Where the caption sits: outside the clip (above / below) or on top of the picture (top / bottom edge). */
export type ClipCaptionPlacement = 'below' | 'above' | 'overlay-bottom' | 'overlay-top';
/** What is behind the caption text. */
export type ClipCaptionBackground = 'accent' | 'dark' | 'color' | 'none';

export const CLIP_CAPTION_PLACEMENTS: readonly ClipCaptionPlacement[] = ['below', 'above', 'overlay-bottom', 'overlay-top'];
export const CLIP_CAPTION_BACKGROUNDS: readonly ClipCaptionBackground[] = ['accent', 'dark', 'color', 'none'];
export const DEFAULT_CLIP_CAPTION_COLOR = '#7c3aed';

export interface ClipCaptionLook {
  placement: ClipCaptionPlacement;
  background: ClipCaptionBackground;
  /** Used when background is 'color'. #rrggbb. */
  color: string;
  /** 0 to 100, how solid the background is ('dark' and 'color'). */
  opacity: number;
}

const isPlacement = (v: unknown): v is ClipCaptionPlacement => CLIP_CAPTION_PLACEMENTS.includes(v as ClipCaptionPlacement);
const isBackground = (v: unknown): v is ClipCaptionBackground => CLIP_CAPTION_BACKGROUNDS.includes(v as ClipCaptionBackground);

export function cleanHexColor(value: unknown, fallback = DEFAULT_CLIP_CAPTION_COLOR): string {
  if (typeof value !== 'string') return fallback;
  const v = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(v)) return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`.toLowerCase();
  return fallback;
}

/**
 * Fills in what a step (or an older payload) left out. Fullscreen clips have no room outside the picture, so a caption
 * set to above/below goes on the picture's matching edge there. Steps made before this option keep the old look:
 * below the clip with the purple band (on the bottom edge when fullscreen).
 */
export function resolveClipCaptionLook(
  raw: { placement?: unknown; background?: unknown; color?: unknown; opacity?: unknown },
  fullscreen = false,
): ClipCaptionLook {
  let placement: ClipCaptionPlacement = isPlacement(raw.placement) ? raw.placement : 'below';
  if (fullscreen && placement === 'below') placement = 'overlay-bottom';
  if (fullscreen && placement === 'above') placement = 'overlay-top';
  const opacityNum = typeof raw.opacity === 'number' && Number.isFinite(raw.opacity) ? raw.opacity : 85;
  return {
    placement,
    background: isBackground(raw.background) ? raw.background : 'accent',
    color: cleanHexColor(raw.color),
    opacity: Math.min(100, Math.max(0, Math.round(opacityNum))),
  };
}

function hexToRgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** The CSS `background` for the caption band, or 'transparent'. */
export function clipCaptionBackgroundCss(look: ClipCaptionLook): string {
  const a = look.opacity / 100;
  switch (look.background) {
    case 'none':
      return 'transparent';
    case 'dark':
      return `rgba(10, 12, 16, ${a})`;
    case 'color':
      return hexToRgba(look.color, a);
    default:
      return 'linear-gradient(90deg, rgba(91, 33, 182, 0.92), rgba(124, 58, 237, 0.92))';
  }
}

/** Text with no band behind it needs a stronger shadow to stay readable over the game. */
export function clipCaptionTextShadow(look: ClipCaptionLook): string {
  return look.background === 'none'
    ? '0 2px 4px rgba(0, 0, 0, 0.9), 0 0 2px rgba(0, 0, 0, 0.9), 0 0 12px rgba(0, 0, 0, 0.6)'
    : '0 1px 2px rgba(0, 0, 0, 0.5)';
}

export const isOverlayPlacement = (p: ClipCaptionPlacement) => p === 'overlay-top' || p === 'overlay-bottom';
