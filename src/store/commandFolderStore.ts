import { create } from 'zustand';
import type { CommandRow } from '../lib/commandProjection';
import {
  addFolder,
  cleanFolderName,
  nudgeFolder,
  removeFolderFromList,
  renameFolderInList,
  rowsInFolder,
} from '../lib/commandFolders';
import { useAutoReplyStore } from './autoReplyStore';
import { useCounterStore } from './counterStore';
import { useProfileStore } from './profileStore';
import { useSequenceStore } from './sequenceStore';

/*
 * Folders on the Commands page. Membership is the `folder` name saved on each command (so it travels with profiles,
 * backups and shared files); this store keeps, per command profile, the folder order, empty folders, which folders
 * are closed and the order of the commands themselves. Losing it only loses empty folders and the orders: folders that
 * hold commands come back from the commands.
 */

const KEY = 'streamer-hub-command-folders-v1';

interface ProfileFolders {
  folders: string[];
  collapsed: string[];
  /** Command row ids (like "sequence:<id>") in the order the streamer arranged them. */
  order: string[];
}

type Saved = Record<string, ProfileFolders>;

function load(): Saved {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (!raw || typeof raw !== 'object') return {};
    const out: Saved = {};
    for (const [id, value] of Object.entries(raw as Record<string, Partial<ProfileFolders>>)) {
      const strings = (list: unknown) => (Array.isArray(list) ? list.map(cleanFolderName).filter(Boolean) : []);
      const ids = Array.isArray(value?.order) ? value.order.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
      out[id] = { folders: strings(value?.folders), collapsed: strings(value?.collapsed), order: ids };
    }
    return out;
  } catch {
    return {};
  }
}

function save(saved: Saved) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // the order and empty folders just won't persist
  }
}

const EMPTY: ProfileFolders = { folders: [], collapsed: [], order: [] };

/** Puts commands into a folder (or out of any with undefined), each through its own store so it is saved. */
export function setCommandsFolder(rows: readonly Pick<CommandRow, 'sourceKind' | 'sourceId'>[], folder: string | undefined) {
  const clean = folder ? cleanFolderName(folder) || undefined : undefined;
  for (const row of rows) {
    if (row.sourceKind === 'counter') useCounterStore.getState().setFolder(row.sourceId, clean);
    else if (row.sourceKind === 'reply') useAutoReplyStore.getState().update(row.sourceId, { folder: clean });
    else useSequenceStore.getState().update(row.sourceId, { folder: clean });
  }
}

interface CommandFolderState {
  saved: Saved;
  /** Folders and closed folders of the active profile. */
  current(): ProfileFolders;
  create(name: string): void;
  /** Renames the folder and moves its commands along. Returns false when the name is empty or taken. */
  rename(from: string, to: string, allRows: readonly CommandRow[]): boolean;
  /** Deletes the folder; its commands stay, out of any folder. */
  remove(name: string, allRows: readonly CommandRow[]): void;
  nudge(name: string, direction: -1 | 1): void;
  toggleCollapsed(name: string): void;
  /** Makes sure a folder a command names is in the saved list (for imported commands). */
  remember(names: readonly string[]): void;
  /** Saves the order of the commands (every command row id, in order). */
  setOrder(ids: readonly string[]): void;
}

export const useCommandFolderStore = create<CommandFolderState>((set, get) => {
  const profileId = () => useProfileStore.getState().activeId || 'default';
  const update = (fn: (p: ProfileFolders) => ProfileFolders) => {
    const id = profileId();
    const saved = { ...get().saved, [id]: fn(get().saved[id] ?? EMPTY) };
    set({ saved });
    save(saved);
  };
  const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

  return {
    saved: load(),
    current: () => get().saved[profileId()] ?? EMPTY,
    create: (name) => update((p) => ({ ...p, folders: addFolder(p.folders, name) })),
    rename: (from, to, allRows) => {
      const current = get().current();
      const list = current.folders.some((f) => same(f, from)) ? current.folders : [...current.folders, from];
      const next = renameFolderInList(list, from, to);
      if (!next) return false;
      const clean = cleanFolderName(to);
      update((p) => ({ ...p, folders: next, collapsed: p.collapsed.map((c) => (same(c, from) ? clean : c)) }));
      setCommandsFolder(rowsInFolder(allRows, from), clean);
      return true;
    },
    remove: (name, allRows) => {
      update((p) => ({ ...p, folders: removeFolderFromList(p.folders, name), collapsed: p.collapsed.filter((c) => !same(c, name)) }));
      setCommandsFolder(rowsInFolder(allRows, name), undefined);
    },
    nudge: (name, direction) => update((p) => ({ ...p, folders: nudgeFolder(p.folders, name, direction) })),
    toggleCollapsed: (name) =>
      update((p) => ({
        ...p,
        collapsed: p.collapsed.some((c) => same(c, name)) ? p.collapsed.filter((c) => !same(c, name)) : [...p.collapsed, name],
      })),
    remember: (names) => {
      const current = get().current().folders;
      const missing = names.filter((n) => !current.some((f) => same(f, n)));
      if (missing.length) update((p) => ({ ...p, folders: missing.reduce(addFolder, p.folders) }));
    },
    setOrder: (ids) => update((p) => ({ ...p, order: [...ids] })),
  };
});
