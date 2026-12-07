import { create } from 'zustand';
import { rpc } from '../rpc';
import { Channels } from '../rpc/contracts';
import type { ChatMessage } from '../rpc/contracts';
import { isIgnoredUser } from '../lib/stats';
import {
  dropTimedVip,
  emptyPerks,
  expiredVips,
  firstChatterFrom,
  grantTimedVip,
  isFirstChatterShielded,
  normalizePerks,
  noteLiveStream,
  pickNewerPerks,
  type FirstChatterSettings,
  type PerksState,
} from '../lib/streamPerks';
import { useConnectionStore } from './connectionStore';
import { useLogStore } from './logStore';

/*
 * Stream perks: first chatter of the stream (pinned in Twitch chat, shielded until the stream ends) and VIPs that last a
 * number of streams. Kept in page storage and mirrored to the host (stream-perks.json) so a restart or a cleared web
 * view keeps them. streamStatus.ts tells this store when the channel goes live or offline.
 */

const KEY = 'streamer-hub-stream-perks-v1';

function readLocal(): PerksState {
  try {
    if (typeof localStorage === 'undefined') return emptyPerks();
    const raw = localStorage.getItem(KEY);
    return raw ? normalizePerks(JSON.parse(raw)) : emptyPerks();
  } catch {
    return emptyPerks();
  }
}

let hostTimer: ReturnType<typeof setTimeout> | null = null;
function persist(state: PerksState) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // the host copy still has it
  }
  if (hostTimer) clearTimeout(hostTimer);
  hostTimer = setTimeout(() => {
    hostTimer = null;
    rpc.invoke(Channels.PerksSave, { json: JSON.stringify(state) }).catch(() => undefined);
  }, 400);
}

const log = (kind: 'trigger' | 'system' | 'obs-error', message: string) => useLogStore.getState().add({ kind, message });

interface PerksStoreState {
  perks: PerksState;
  /** Start time of the stream on now; null when offline or not known. */
  liveStream: number | null;
  /** Whether the live status has been seen at least once (expiry waits for it). */
  statusKnown: boolean;
  loadFromHost(): Promise<void>;
  setSettings(patch: Partial<FirstChatterSettings>): void;
  /** streamStatus.ts: the latest answer from Twitch. */
  onStreamStatus(live: boolean, startedAt?: number): void;
  /** Twitch connection lost: the live status is unknown again. */
  onStatusUnknown(): void;
  onChatMessage(message: ChatMessage): void;
  isShielded(login: string): boolean;
  grantVip(login: string, displayName: string, streams: number): void;
  forgetVip(login: string): void;
  /** Removes VIP from timed VIPs whose last stream is over. */
  expireNow(): Promise<void>;
}

let expiring = false;

export const usePerksStore = create<PerksStoreState>((set, get) => {
  const commit = (perks: PerksState) => {
    set({ perks });
    persist(perks);
  };

  return {
    perks: readLocal(),
    liveStream: null,
    statusKnown: false,

    loadFromHost: async () => {
      try {
        const res = await rpc.invoke(Channels.PerksLoad, undefined);
        if (!res?.json) return;
        const host = normalizePerks(JSON.parse(res.json));
        const chosen = pickNewerPerks(get().perks, host);
        if (chosen !== get().perks) {
          set({ perks: chosen });
          try {
            localStorage.setItem(KEY, JSON.stringify(chosen));
          } catch {
            void 0;
          }
        }
      } catch {
        // keep the page copy
      }
    },

    setSettings: (patch) => {
      const perks = get().perks;
      commit({ ...perks, updatedAt: Date.now(), settings: { ...perks.settings, ...patch } });
    },

    onStreamStatus: (live, startedAt) => {
      const stream = live && startedAt && startedAt > 0 ? startedAt : null;
      if (live && stream === null) return; // live without a start time: nothing to key it by
      set({ liveStream: stream, statusKnown: true });
      if (stream !== null) {
        const next = noteLiveStream(get().perks, stream, Date.now());
        if (next !== get().perks) commit(next);
      }
      void get().expireNow();
    },

    onStatusUnknown: () => set({ liveStream: null, statusKnown: false }),

    onChatMessage: (message) => {
      const { perks, liveStream } = get();
      const broadcaster = useConnectionStore.getState().twitchChannel?.replace(/^#+/, '');
      const hiddenBots = useConnectionStore.getState().hiddenBots;
      const first = firstChatterFrom(perks, message, liveStream, Date.now(), (login) => isIgnoredUser(login, broadcaster, ...hiddenBots));
      if (!first) return;
      commit({ ...perks, updatedAt: Date.now(), firstChatter: first });
      log('trigger', `First chatter of the stream: ${first.displayName}`);
      if (perks.settings.pin && first.messageId) {
        rpc
          .invoke(Channels.TwitchPinMessage, { messageId: first.messageId })
          .then((res) => {
            if (!res?.ok) log('obs-error', `Could not pin ${first.displayName}'s first message: ${res?.error ?? 'unknown error'}`);
          })
          .catch((err: unknown) => log('obs-error', `Could not pin ${first.displayName}'s first message: ${err instanceof Error ? err.message : String(err)}`));
      }
    },

    isShielded: (login) => isFirstChatterShielded(get().perks, login, get().liveStream),

    grantVip: (login, displayName, streams) => {
      commit(grantTimedVip(get().perks, login, displayName, streams, get().liveStream, Date.now()));
    },

    forgetVip: (login) => {
      const next = dropTimedVip(get().perks, login, Date.now());
      if (next !== get().perks) commit(next);
    },

    expireNow: async () => {
      if (expiring || !get().statusKnown || !useConnectionStore.getState().twitchConnected) return;
      const due = expiredVips(get().perks, get().liveStream);
      if (due.length === 0) return;
      expiring = true;
      try {
        for (const vip of due) {
          try {
            const res = await rpc.invoke(Channels.TwitchModerationUnvip, { target: vip.login });
            // Someone already took the badge away (or they changed name): nothing left to remove
            const gone = res?.ok || /not a vip|not vip|422/i.test(res?.error ?? '');
            if (gone) {
              get().forgetVip(vip.login);
              log('trigger', `VIP of ${vip.displayName} ended after ${vip.streams} stream${vip.streams === 1 ? '' : 's'}.`);
            } else {
              log('obs-error', `Could not remove the VIP of ${vip.displayName}: ${res?.error ?? 'unknown error'}. Trying again later.`);
            }
          } catch (err) {
            log('obs-error', `Could not remove the VIP of ${vip.displayName}: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      } finally {
        expiring = false;
      }
    },
  };
});
