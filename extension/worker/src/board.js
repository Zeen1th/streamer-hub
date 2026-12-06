// The published board's shape. The Worker keeps only what the panel draws: public Twitch names and counts.

export const MAX_ROWS = 20;
export const MAX_NAME = 40;
export const MAX_COUNT = 1_000_000;

/**
 * Validates a publish body. Returns null when it is not usable, otherwise the rows and timestamp to store.
 * Anything that could break the panel or bloat KV is refused rather than trimmed silently.
 */
export function parseBoard(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const rows = body.rows;
  const at = body.at;
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) return null;
  if (typeof at !== 'number' || !Number.isFinite(at) || at < 0) return null;
  const clean = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') return null;
    const login = typeof row.login === 'string' ? row.login.trim().toLowerCase() : '';
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    const count = row.count;
    if (!login || login.length > 25) return null;
    if (!name || name.length > MAX_NAME) return null;
    if (!Number.isInteger(count) || count < 0 || count > MAX_COUNT) return null;
    const avatarUrl = typeof row.avatarUrl === 'string' && /^https:\/\//.test(row.avatarUrl) && row.avatarUrl.length <= 300 ? row.avatarUrl : undefined;
    clean.push(avatarUrl ? { login, name, count, avatarUrl } : { login, name, count });
  }
  return { rows: clean, at };
}
