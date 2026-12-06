// Pure view decisions for the First Chatter panel, kept out of the DOM so they can be tested with node:test.

/** A board older than this is shown with a quiet "last updated" note. */
export const STALE_MS = 24 * 60 * 60 * 1000;

/**
 * What the panel should draw for a board response:
 * - unlinked: the channel never pasted its pairing code
 * - empty: linked, but nobody has been first yet
 * - stale: rows exist but were published more than a day ago
 * - rows: the normal board
 */
export function viewState(board, now) {
  if (!board || board.linked === false) return 'unlinked';
  const rows = Array.isArray(board.rows) ? board.rows : [];
  if (rows.length === 0) return 'empty';
  if (typeof board.at === 'number' && now - board.at > STALE_MS) return 'stale';
  return 'rows';
}

/** Letters for the avatar fallback disc (the first two letters of the name). */
export function initials(name) {
  const clean = String(name ?? '').trim();
  if (!clean) return '?';
  const word = clean.split(/\s+/)[0];
  const chars = [...word];
  if (chars.length === 1) return chars[0].toUpperCase();
  return (chars[0] + chars[1]).toUpperCase();
}
