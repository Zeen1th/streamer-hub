// Folders on the Commands page. A command remembers its folder by name (the `folder` field saved with it, so profiles,
// backups and shared files carry it). The page keeps the folder order, empty folders and which ones are closed.
// Pure and unit tested; commandFolderStore.ts persists the page side.

export const MAX_FOLDER_NAME = 40;

export function cleanFolderName(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, MAX_FOLDER_NAME).trim() : '';
}

const sameName = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

/** The saved folder for a stored name, matched without case, so "Games" and "games" are one folder. */
export function findFolder(folders: readonly string[], name: string): string | undefined {
  return folders.find((f) => sameName(f, name));
}

/**
 * Every folder to show, in order: the saved order first, then folders that only exist because a command names them
 * (a command imported from a shared file, or the page storage was lost), in the order they first appear.
 */
export function allFolders(saved: readonly string[], rows: readonly { folder?: string }[]): string[] {
  const out: string[] = [];
  const add = (name: string | undefined) => {
    const clean = cleanFolderName(name);
    if (clean && !findFolder(out, clean)) out.push(clean);
  };
  saved.forEach(add);
  rows.forEach((row) => add(row.folder));
  return out;
}

export interface FolderSection<T> {
  name: string;
  rows: T[];
}

/**
 * Splits the visible rows into folders and loose rows. `hideEmpty` drops folders with no visible rows (while searching
 * or on a type tab, an empty folder is noise).
 */
export function groupRowsByFolder<T extends { folder?: string }>(
  folders: readonly string[],
  rows: readonly T[],
  hideEmpty = false,
): { sections: FolderSection<T>[]; loose: T[] } {
  const sections: FolderSection<T>[] = folders.map((name) => ({ name, rows: [] }));
  const loose: T[] = [];
  for (const row of rows) {
    const clean = cleanFolderName(row.folder);
    const section = clean ? sections.find((s) => sameName(s.name, clean)) : undefined;
    if (section) section.rows.push(row);
    else loose.push(row);
  }
  return { sections: hideEmpty ? sections.filter((s) => s.rows.length > 0) : sections, loose };
}

/** Adds a folder at the end. Returns the list unchanged for an empty name or one already used. */
export function addFolder(folders: readonly string[], name: string): string[] {
  const clean = cleanFolderName(name);
  if (!clean || findFolder(folders, clean)) return [...folders];
  return [...folders, clean];
}

/** A unique "New folder", "New folder 2", ... name. */
export function nextFolderName(folders: readonly string[], base: string): string {
  if (!findFolder(folders, base)) return base;
  for (let n = 2; ; n++) {
    const name = `${base} ${n}`;
    if (!findFolder(folders, name)) return name;
  }
}

/** Renames in the list. Refuses (returns null) an empty name or one another folder already has. */
export function renameFolderInList(folders: readonly string[], from: string, to: string): string[] | null {
  const clean = cleanFolderName(to);
  if (!clean) return null;
  const other = findFolder(folders, clean);
  if (other && !sameName(other, from)) return null;
  return folders.map((f) => (sameName(f, from) ? clean : f));
}

export function removeFolderFromList(folders: readonly string[], name: string): string[] {
  return folders.filter((f) => !sameName(f, name));
}

/** Moves a folder one place earlier (-1) or later (+1). */
export function nudgeFolder(folders: readonly string[], name: string, direction: -1 | 1): string[] {
  const from = folders.findIndex((f) => sameName(f, name));
  const to = from + direction;
  if (from < 0 || to < 0 || to >= folders.length) return [...folders];
  const next = [...folders];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Ids of the commands sitting in a folder (used to rename or empty it). */
export function rowsInFolder<T extends { folder?: string }>(rows: readonly T[], name: string): T[] {
  return rows.filter((row) => !!row.folder && sameName(cleanFolderName(row.folder), name));
}
