// The order of commands on the Commands page, set by the streamer (drag, or Move up / Move down). The page keeps one
// list of command ids per profile; commands it does not list yet (new or imported ones) come after, in their natural
// order. Pure and unit tested; commandFolderStore.ts saves it.

/** Rows in the saved order; unknown rows keep their natural order after the known ones. */
export function applyCommandOrder<T extends { id: string }>(rows: readonly T[], order: readonly string[]): T[] {
  if (order.length === 0) return [...rows];
  const rank = new Map<string, number>();
  order.forEach((id, index) => {
    if (!rank.has(id)) rank.set(id, index);
  });
  return rows
    .map((row, index) => ({ row, index, rank: rank.get(row.id) ?? Number.POSITIVE_INFINITY }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.row);
}

/**
 * Moves `moving` (kept in their current relative order) just before or after `target`; with no target, to the end.
 * `all` is every command id in its current order. Dropping a command onto itself changes nothing.
 */
export function moveCommands(
  all: readonly string[],
  moving: readonly string[],
  target: string | null,
  place: 'before' | 'after',
): string[] {
  const movingSet = new Set(moving);
  if (target !== null && movingSet.has(target)) return [...all];
  const moved = all.filter((id) => movingSet.has(id));
  const rest = all.filter((id) => !movingSet.has(id));
  if (target === null) return [...rest, ...moved];
  const at = rest.indexOf(target);
  if (at < 0) return [...rest, ...moved];
  const insert = place === 'before' ? at : at + 1;
  return [...rest.slice(0, insert), ...moved, ...rest.slice(insert)];
}

/**
 * Move up (-1) or down (+1) by one place among `visible` (the commands shown in the same folder), swapping with that
 * neighbour in the full order `all`. At either end nothing changes.
 */
export function nudgeCommand(all: readonly string[], visible: readonly string[], id: string, direction: -1 | 1): string[] {
  const at = visible.indexOf(id);
  const neighbour = visible[at + direction];
  if (at < 0 || neighbour === undefined) return [...all];
  const next = [...all];
  const a = next.indexOf(id);
  const b = next.indexOf(neighbour);
  if (a < 0 || b < 0) return next;
  [next[a], next[b]] = [next[b], next[a]];
  return next;
}
