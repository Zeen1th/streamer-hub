import { create } from 'zustand';
import type {
  ChatMessage,
  Counter,
  CounterAction,
  CounterCommandConfig,
  CounterSetCommandConfig,
  LogKind,
  ObsOutputConfig,
  TwitchCategory,
} from '../rpc/contracts';
import { Channels } from '../rpc/contracts';
import { rpc } from '../rpc';
import {
  cooldownRemainingSeconds,
  hasPermission,
  parseCommand,
  parseCounterValue,
  renderTemplate,
  stripCounterFromTitle,
} from '../lib/counterRules';
import { counterSyncQueue } from '../lib/counterSyncQueue';
import { titleUpdateQueue } from '../lib/titleUpdateQueue';
import { RANK_KEYS, t } from '../i18n/translations';
import type { Language } from '../i18n/translations';
import { useLogStore } from './logStore';
import { useSettingsStore } from './settingsStore';

export type ObsWriteStatus = 'idle' | 'writing' | 'ok' | 'error';

interface ObsStatus {
  state: ObsWriteStatus;
  message: string | null;
  at: string | null;
}

interface CounterStoreState {
  counters: Counter[];
  selectedId: string | null;
  lastTriggerAt: Record<string, Partial<Record<CounterAction | 'set', number>>>;
  lastTriggerUser: Record<string, string | null>;
  obsStatus: Record<string, ObsStatus>;
  configSync: { state: 'idle' | 'syncing' | 'saved' | 'error'; at: string | null };
  hydrate(counters: Counter[]): void;
  /** Put counter settings back as `next` (used by undo / redo). Live counts of counters that still exist are kept. */
  restoreCounters(next: Counter[]): void;
  select(id: string | null): void;
  addCounter(): void;
  removeCounter(id: string): void;
  updateName(id: string, name: string): void;
  /** Puts the counter in a Commands page folder (undefined = out of any folder). */
  setFolder(id: string, folder: string | undefined): void;
  updateCommand(id: string, action: CounterAction, patch: Partial<CounterCommandConfig>): void;
  /** The optional "!set 6000" command. */
  updateSetCommand(id: string, patch: Partial<CounterSetCommandConfig>): void;
  updateObs(id: string, patch: Partial<ObsOutputConfig>): void;
  updateTitle(id: string, patch: { titleEnabled?: boolean; titleTemplate?: string; titleCategory?: TwitchCategory | null }): void;
  applyTitle(id: string): Promise<boolean>;
  detachTitle(id: string): Promise<boolean>;
  setLiveStreamTitle(title: string): Promise<boolean>;
  incrementManual(id: string): void;
  decrementManual(id: string): void;
  resetManual(id: string): void;
  triggerAction(id: string, action: CounterAction, source: 'manual' | 'keybind'): boolean;
  handleChatMessage(message: ChatMessage): void;
  testWrite(id: string): void;
  flushPending(): Promise<void>;
}

/** What a counter's "set" command looks like before the streamer has touched it (older counters have none saved). */
function defaultSetCommand(counter: Counter): CounterSetCommandConfig {
  const slug = counter.commands.increase.commandName || 'counter';
  return { enabled: false, commandName: `${slug}set`, permission: 'mod', cooldownSeconds: 0 };
}

const COMMAND_LABELS: Record<CounterAction, string> = {
  increase: '+1',
  decrease: '−1',
  reset: '0',
};

const tr = (key: string, params?: Record<string, string | number>): string => {
  const lang: Language = useSettingsStore.getState().language === 'ar' ? 'ar' : 'en';
  return t(lang, key, params);
};

export const useCounterStore = create<CounterStoreState>((set, get) => {
  const log = (kind: LogKind, message: string, username?: string, count?: number) => {
    useLogStore.getState().add({ kind, message, username, count });
  };

  const failWrite = (id: string, message: string) => {
    set((s) => ({ obsStatus: { ...s.obsStatus, [id]: { state: 'error', message, at: new Date().toISOString() } } }));
    log('obs-error', tr('log.obsFailed', { msg: message }));
  };

  const syncTwitchTitle = (counter: Counter): Promise<void> =>
    titleUpdateQueue.enqueue(async () => {
      if (!counter.titleEnabled || !counter.titleTemplate?.trim()) return;

      let currentTitle: string | null = null;
      try {
        const titleRes = await rpc.invoke(Channels.TwitchGetTitle, undefined);
        if (titleRes.ok && titleRes.title) currentTitle = titleRes.title;
      } catch {
      }

      const title = renderTemplate(counter.titleTemplate, counter.count, null, currentTitle, counter.name).trim();
      if (!title) return;
      const result = await rpc.invoke(Channels.TwitchUpdateTitle, { title, gameId: counter.titleCategory?.id });
      if (!result.ok) log('system', counter.name + ' · ' + (result.error ?? 'TITLE UPDATE FAILED'));
    }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'TITLE UPDATE FAILED';
      log('system', `${counter.name} · ${message}`);
    });

  const persistCounter = (counter: Counter, syncTitle = false) => {
    set({ configSync: { state: 'syncing', at: null } });
    void counterSyncQueue
      .enqueue(async () => {
        const result = await rpc.invoke(Channels.CountersSave, { counter });
        if (!result.ok) throw new Error('COUNTER SAVE FAILED');
        if (syncTitle) await syncTwitchTitle(counter);
      })
      .then(() => set({ configSync: { state: 'saved', at: new Date().toISOString() } }))
      .catch((error: unknown) => {
        set({ configSync: { state: 'error', at: new Date().toISOString() } });
        const message = error instanceof Error ? error.message : 'COUNTER SAVE FAILED';
        log('system', `${counter.name} · ${message}`);
      });
  };

  const writeObs = (id: string, force = false, logSuccess = false) => {
    const counter = get().counters.find((c) => c.id === id);
    if (!counter) return;
    if (!force && !counter.obs.enabled) return;
    if (!counter.obs.filePath.trim()) {
      set((s) => ({
        obsStatus: { ...s.obsStatus, [id]: { state: 'error', message: tr('log.noTargetFile'), at: new Date().toISOString() } },
      }));
      return;
    }
    set((s) => ({ obsStatus: { ...s.obsStatus, [id]: { state: 'writing', message: null, at: null } } }));
    const content = renderTemplate(counter.obs.template, counter.count, get().lastTriggerUser[id] ?? null, null, counter.name);
    rpc
      .invoke(Channels.ObsWrite, { filePath: counter.obs.filePath, content })
      .then((result) => {
        if (result.ok) {
          set((s) => ({
            obsStatus: { ...s.obsStatus, [id]: { state: 'ok', message: null, at: new Date().toISOString() } },
          }));
          if (logSuccess) log('obs-ok', `${counter.name} · ${tr('log.testOk')}`);
        } else {
          failWrite(id, result.error ?? 'WRITE FAILED');
        }
      })
      .catch((error: unknown) => {
        failWrite(id, error instanceof Error ? error.message : 'WRITE FAILED');
      });
  };

  const syncCount = (id: string, source: 'manual' | 'chat' | 'keybind') => {
    const counter = get().counters.find((c) => c.id === id);
    if (!counter) return;
    writeObs(id);
    void counterSyncQueue
      .enqueue(async () => {
        const result = await rpc.invoke(Channels.CountersSetCount, { counterId: id, count: counter.count, source });
        if (!result.ok || result.count !== counter.count) throw new Error('COUNTER SAVE FAILED');
        await syncTwitchTitle(counter);
      })
      .catch((error: unknown) => {
        set({ configSync: { state: 'error', at: new Date().toISOString() } });
        const message = error instanceof Error ? error.message : 'COUNTER SAVE FAILED';
        log('system', `${counter.name} · ${message}`);
      });
  };

  const applySet = (id: string, username: string | null, argument: string): boolean => {
    const counter = get().counters.find((c) => c.id === id);
    const command = counter?.commands.set;
    if (!counter || !command?.enabled) return false;
    const now = Date.now();
    const lastAt = get().lastTriggerAt[counter.id]?.set ?? null;
    const remaining = cooldownRemainingSeconds(now, lastAt, command.cooldownSeconds);
    if (remaining !== null) {
      log('cooldown-denied', counter.name + ' · ' + tr('log.cooldown', { user: username ?? 'STREAMER', s: remaining }), username ?? undefined);
      return false;
    }
    const value = parseCounterValue(argument);
    if (value === null) {
      // Not a number: leave the counter alone and do not use up the cooldown.
      log('system', `${counter.name} · ${tr('log.setNeedsNumber', { cmd: command.commandName })}`.slice(0, 120), username ?? undefined);
      return false;
    }
    set((s) => ({
      counters: s.counters.map((c) => (c.id === id ? { ...c, count: value } : c)),
      lastTriggerUser: { ...s.lastTriggerUser, [id]: username },
      lastTriggerAt: { ...s.lastTriggerAt, [id]: { ...s.lastTriggerAt[id], set: now } },
    }));
    log('trigger', `${counter.name} · ${tr('log.triggeredSet', { user: username ?? '', cmd: command.commandName, n: value })}`.slice(0, 120), username ?? undefined, value);
    syncCount(id, 'chat');
    return true;
  };

  const applyAction = (
    id: string,
    action: CounterAction,
    source: 'manual' | 'chat' | 'keybind',
    username: string | null,
    argument = '',
  ) => {
    const counter = get().counters.find((c) => c.id === id);
    if (!counter) return false;
    const command = counter.commands[action];
    const now = Date.now();
    const lastAt = get().lastTriggerAt[counter.id]?.[action] ?? null;
    const remaining = cooldownRemainingSeconds(now, lastAt, command.cooldownSeconds);
    if (remaining !== null) {
      log('cooldown-denied', counter.name + ' · ' + tr('log.cooldown', { user: username ?? 'STREAMER', s: remaining }), username ?? undefined);
      return false;
    }
    let next = counter.count;
    let kind: LogKind = 'manual';
    let message: string;
    if (action === 'increase') {
      next = counter.count + 1;
      message = source === 'chat'
        ? tr('log.triggered', {
            user: username ?? '',
            cmd: `${command.commandName}${argument ? ` ${argument}` : ''}`,
            effect: COMMAND_LABELS.increase,
          })
        : tr('log.adjustedUp');
      kind = source === 'chat' ? 'trigger' : 'manual';
    } else if (action === 'decrease') {
      next = Math.max(0, counter.count - 1);
      message = source === 'chat'
        ? tr('log.triggered', {
            user: username ?? '',
            cmd: `${command.commandName}${argument ? ` ${argument}` : ''}`,
            effect: COMMAND_LABELS.decrease,
          })
        : tr('log.adjustedDown');
      kind = source === 'chat' ? 'trigger' : 'manual';
    } else {
      next = 0;
      message = source === 'chat'
        ? tr('log.triggeredReset', { user: username ?? '', cmd: command.commandName })
        : tr('log.counterReset');
      kind = source === 'chat' ? 'trigger' : 'reset';
    }
    set((s) => ({
      counters: s.counters.map((c) => (c.id === id ? { ...c, count: next } : c)),
      lastTriggerUser: { ...s.lastTriggerUser, [id]: username },
      lastTriggerAt: { ...s.lastTriggerAt, [id]: { ...s.lastTriggerAt[id], [action]: now } },
    }));
    log(kind, `${counter.name} · ${message}`.slice(0, 80), username ?? undefined, next);
    syncCount(id, source);
    return true;
  };

  return {
    counters: [],
    selectedId: null,
    lastTriggerAt: {},
    lastTriggerUser: {},
    obsStatus: {},
    configSync: { state: 'idle', at: null },

    hydrate: (counters) => {
      set((s) => ({
        counters,
        selectedId: s.selectedId && counters.some((c) => c.id === s.selectedId) ? s.selectedId : (counters[0]?.id ?? null),
      }));
      const entries = useLogStore.getState().entries;
      if (entries.length === 0) {
        log('system', tr('log.sessionStarted'));
      } else {
        const total = counters.reduce((sum, c) => sum + c.count, 0);
        if (total > 0) log('system', tr('log.countersRestored', { n: counters.length, total }));
      }
    },

    select: (id) => set({ selectedId: id }),

    addCounter: () => {
      const { counters } = get();
      let seq = counters.length + 1;
      let name = `Counter ${seq}`;
      while (counters.some((c) => c.name === name)) {
        seq += 1;
        name = `Counter ${seq}`;
      }
      const slug = name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'counter';
      const counter: Counter = {
        id: crypto.randomUUID(),
        name,
        count: 0,
        commands: {
          increase: { commandName: slug, permission: 'everyone', cooldownSeconds: 10 },
          decrease: { commandName: `${slug}down`, permission: 'everyone', cooldownSeconds: 10 },
          reset: { commandName: `${slug}reset`, permission: 'everyone', cooldownSeconds: 0 },
          set: { enabled: false, commandName: `${slug}set`, permission: 'mod', cooldownSeconds: 0 },
        },
        obs: { enabled: false, filePath: '', template: `${name}: {count}` },
        titleEnabled: false,
        titleTemplate: `{title} | ${name}: {count}`,
      };
      set((s) => ({ counters: [...s.counters, counter], selectedId: counter.id }));
      persistCounter(counter);
      log('system', tr('log.counterCreated', { name }));
    },

    restoreCounters: (next) => {
      const current = get().counters;
      const before = new Map(current.map((item) => [item.id, item]));
      const configOf = (counter: Counter) => JSON.stringify({ ...counter, count: 0 });
      const merged = next.map((counter) => {
        const existing = before.get(counter.id);
        return existing ? { ...counter, count: existing.count } : counter;
      });
      set((s) => ({
        counters: merged,
        selectedId: merged.some((c) => c.id === s.selectedId) ? s.selectedId : (merged[0]?.id ?? null),
      }));
      for (const counter of merged) {
        const existing = before.get(counter.id);
        if (!existing || configOf(existing) !== configOf(counter)) persistCounter(counter, false);
      }
      const keep = new Set(merged.map((counter) => counter.id));
      for (const old of current) {
        if (keep.has(old.id)) continue;
        void counterSyncQueue
          .enqueue(async () => {
            const result = await rpc.invoke(Channels.CountersDelete, { counterId: old.id });
            if (!result.ok) throw new Error('COUNTER DELETE FAILED');
          })
          .catch(() => undefined);
      }
    },

    removeCounter: (id) => {
      const { counters, selectedId } = get();
      const remaining = counters.filter((c) => c.id !== id);
      const removed = counters.find((c) => c.id === id);
      set((s) => ({
        counters: remaining,
        selectedId: selectedId === id ? (remaining[0]?.id ?? null) : selectedId,
        obsStatus: Object.fromEntries(Object.entries(s.obsStatus).filter(([key]) => key !== id)),
        lastTriggerAt: Object.fromEntries(Object.entries(s.lastTriggerAt).filter(([key]) => key !== id)),
        lastTriggerUser: Object.fromEntries(Object.entries(s.lastTriggerUser).filter(([key]) => key !== id)),
      }));
      void counterSyncQueue
        .enqueue(async () => {
          const result = await rpc.invoke(Channels.CountersDelete, { counterId: id });
          if (!result.ok) throw new Error('COUNTER DELETE FAILED');
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : 'COUNTER DELETE FAILED';
          log('system', `${removed?.name ?? id} · ${message}`);
        });
      if (removed) log('system', tr('log.counterDeleted', { name: removed.name }));
    },

    updateName: (id, name) => {
      set((s) => ({ counters: s.counters.map((c) => (c.id === id ? { ...c, name } : c)) }));
      const counter = get().counters.find((c) => c.id === id);
      if (counter) persistCounter(counter);
    },

    setFolder: (id, folder) => {
      set((s) => ({ counters: s.counters.map((c) => (c.id === id ? { ...c, folder } : c)) }));
      const counter = get().counters.find((c) => c.id === id);
      if (counter) persistCounter(counter);
    },

    updateCommand: (id, action, patch) => {
      set((s) => ({
        counters: s.counters.map((c) =>
          c.id === id ? { ...c, commands: { ...c.commands, [action]: { ...c.commands[action], ...patch } } } : c,
        ),
      }));
      const counter = get().counters.find((c) => c.id === id);
      if (counter) persistCounter(counter);
    },

    updateSetCommand: (id, patch) => {
      set((s) => ({
        counters: s.counters.map((c) =>
          c.id === id ? { ...c, commands: { ...c.commands, set: { ...defaultSetCommand(c), ...c.commands.set, ...patch } } } : c,
        ),
      }));
      const counter = get().counters.find((c) => c.id === id);
      if (counter) persistCounter(counter);
    },

    updateTitle: (id, patch) => {
      const prev = get().counters.find((c) => c.id === id);
      set((s) => ({
        counters: s.counters.map((c) => (c.id === id ? { ...c, ...patch } : c)),
      }));
      const counter = get().counters.find((c) => c.id === id);
      if (counter) {
        if (patch.titleEnabled === true) {
          persistCounter(counter, true);
        } else if (patch.titleEnabled === false && prev?.titleEnabled) {
          // When turning OFF, strip the counter from the live Twitch title
          persistCounter(counter, false);
          void titleUpdateQueue.enqueue(async () => {
            try {
              const titleRes = await rpc.invoke(Channels.TwitchGetTitle, undefined);
              if (titleRes.ok && titleRes.title) {
                const cleanTitle = stripCounterFromTitle(titleRes.title, counter.titleTemplate);
                if (cleanTitle && cleanTitle !== titleRes.title) {
                  await rpc.invoke(Channels.TwitchUpdateTitle, { title: cleanTitle });
                  log('system', `${counter.name} · Restored clean stream title: "${cleanTitle}"`);
                }
              }
            } catch {
            }
          });
        } else {
          // Plain template edit or other update: do not wipe live Twitch title
          persistCounter(counter, false);
        }
      }
    },

    applyTitle: async (id) => {
      const counter = get().counters.find((c) => c.id === id);
      if (!counter || !counter.titleTemplate?.trim()) return false;
      const template = counter.titleTemplate;
      try {
        if (!counter.titleEnabled) {
          set((s) => ({
            counters: s.counters.map((c) => (c.id === id ? { ...c, titleEnabled: true } : c)),
          }));
          const reenabled = get().counters.find((c) => c.id === id);
          if (reenabled) persistCounter(reenabled, false);
        }
        await titleUpdateQueue.enqueue(async () => {
          let currentTitle: string | null = null;
          try {
            const titleRes = await rpc.invoke(Channels.TwitchGetTitle, undefined);
            if (titleRes.ok && titleRes.title) currentTitle = titleRes.title;
          } catch {
          }
          const title = renderTemplate(template, counter.count, null, currentTitle, counter.name).trim();
          if (!title) return;
          const result = await rpc.invoke(Channels.TwitchUpdateTitle, { title, gameId: counter.titleCategory?.id });
          if (!result.ok) throw new Error(result.error ?? 'TITLE UPDATE FAILED');
        });
        return true;
      } catch {
        return false;
      }
    },

    detachTitle: async (id) => {
      const counter = get().counters.find((c) => c.id === id);
      if (!counter) return false;
      try {
        set((s) => ({
          counters: s.counters.map((c) => (c.id === id ? { ...c, titleEnabled: false } : c)),
        }));
        const updated = get().counters.find((c) => c.id === id);
        if (updated) persistCounter(updated, false);

        await titleUpdateQueue.enqueue(async () => {
          const titleRes = await rpc.invoke(Channels.TwitchGetTitle, undefined);
          if (titleRes.ok && titleRes.title) {
            const cleanTitle = stripCounterFromTitle(titleRes.title, counter.titleTemplate);
            if (cleanTitle && cleanTitle !== titleRes.title) {
              await rpc.invoke(Channels.TwitchUpdateTitle, { title: cleanTitle });
              log('system', `${counter.name} · Detached from title: "${cleanTitle}"`);
            }
          }
        });
        return true;
      } catch {
        return false;
      }
    },

    setLiveStreamTitle: async (newTitle: string) => {
      const trimmed = newTitle.trim();
      if (!trimmed) return false;
      try {
        const result = await rpc.invoke(Channels.TwitchUpdateTitle, { title: trimmed });
        if (!result.ok) {
          log('system', `Title update failed: ${result.error ?? 'UNKNOWN'}`);
          return false;
        }

        log('system', `Stream title updated to: "${trimmed}"`);
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'TITLE UPDATE FAILED';
        log('system', message);
        return false;
      }
    },

    updateObs: (id, patch) => {

      set((s) => ({
        counters: s.counters.map((c) => (c.id === id ? { ...c, obs: { ...c.obs, ...patch } } : c)),
      }));
      const counter = get().counters.find((c) => c.id === id);
      if (!counter) return;
      persistCounter(counter);
      if (!counter.obs.enabled) {
        set((s) => ({ obsStatus: { ...s.obsStatus, [id]: { state: 'idle', message: null, at: null } } }));
        return;
      }
      writeObs(id);
    },

    incrementManual: (id) => { applyAction(id, 'increase', 'manual', null); },
    decrementManual: (id) => { applyAction(id, 'decrease', 'manual', null); },
    resetManual: (id) => { applyAction(id, 'reset', 'manual', null); },
    triggerAction: (id, action, source) => applyAction(id, action, source, null),

    handleChatMessage: (message) => {
      const { counters } = get();
      for (const counter of counters) {
        for (const action of ['increase', 'decrease', 'reset'] as CounterAction[]) {
          const command = counter.commands[action];
          const parsed = parseCommand(message.message, command.commandName);
          if (!parsed) continue;
          if (!hasPermission(message, command.permission)) {
            log(
              'permission-denied',
              `${counter.name} · ${tr('log.below', { user: message.username, rank: tr(RANK_KEYS[command.permission]) })}`,
              message.username,
            );
            return;
          }
          applyAction(counter.id, action, 'chat', message.username, parsed.argument);
          return;
        }

        const setCommand = counter.commands.set;
        if (setCommand?.enabled && setCommand.commandName) {
          const parsed = parseCommand(message.message, setCommand.commandName);
          if (!parsed) continue;
          if (!hasPermission(message, setCommand.permission)) {
            log(
              'permission-denied',
              `${counter.name} · ${tr('log.below', { user: message.username, rank: tr(RANK_KEYS[setCommand.permission]) })}`,
              message.username,
            );
            return;
          }
          applySet(counter.id, message.username, parsed.argument);
          return;
        }
      }
    },

    testWrite: (id) => writeObs(id, true, true),
    flushPending: () => counterSyncQueue.drain(),
  };
});
