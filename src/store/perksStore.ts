import { create } from 'zustand';
import { rpc } from '../rpc';
import { Channels } from '../rpc/contracts';
import type { ChatMessage } from '../rpc/contracts';
import { earliestSince, pushCandidate, type FirstCandidate, type StreamClock } from '../lib/firstChatter';
import { sameStream, type LiveState } from '../lib/liveTracker';
import { isIgnoredUser } from '../lib/stats';
import {
  dropTimedVip,
  emptyPerks,
  expiredVips,
  firstChatterFrom,
  grantTimedVip,
  isFirstChatterShielded,
  loginKey,
  normalizePerks,
  noteLiveStream,
  pickNewerPerks,
  renameInPerks,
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
  /** Start time of the stream on now (OBS or Twitch); null when offline or not known. */
  liveStream: number | null;
  /** The same by Twitch only: what timed VIPs are counted by. */
  twitchStream: number | null;
  /** Whether Twitch's live status has been seen at least once (expiry waits for it). */
  statusKnown: boolean;
  loadFromHost(): Promise<void>;
  setSettings(patch: Partial<FirstChatterSettings>): void;
  /** streamStatus.ts: is the channel live, by OBS or Twitch. Decides the first chatter. */
  onLiveState(state: LiveState): void;
  /** streamStatus.ts: the latest answer from Twitch. Counts timed VIPs. */
  onStreamStatus(live: boolean, startedAt?: number): void;
  /** Twitch connection lost: the live status is unknown again. */
  onStatusUnknown(): void;
  onChatMessage(message: ChatMessage): void;
  isShielded(login: string): boolean;
  grantVip(login: string, displayName: string, streams: number): void;
  forgetVip(login: string): void;
  /** A viewer changed their Twitch name. */
  renameViewer(from: string, to: string, displayName: string): void;
  /** Removes VIP from timed VIPs whose last stream is over. */
  expireNow(): Promise<void>;
}

let expiring = false;

/** Recent viewer lines, so the stream's real first is found even when the start is noticed late. */
const recent: FirstCandidate[] = [];
/** Who was first in the stream on now. Remembered while the perk is off, so switching it on mid-stream picks right. */
let heard: { stream: number; line: FirstCandidate } | null = null;
let clock: StreamClock = 'twitch';
const PIN_RETRY_MS = 8_000;

/** Tests: forget what was heard. */
export function resetPerksRuntime() {
  recent.length = 0;
  heard = null;
}

export const usePerksStore = create<PerksStoreState>((set, get) => {
  const commit = (perks: PerksState) => {
    set({ perks });
    persist(perks);
  };

  const pin = (messageId: string, name: string, lastTry: boolean) => {
    const failed = (reason: string) => {
      if (lastTry) log('obs-error', `Could not pin ${name}'s first message: ${reason}`);
      // Right at the start Twitch may not be ready for it yet
      else setTimeout(() => pin(messageId, name, true), PIN_RETRY_MS);
    };
    rpc
      .invoke(Channels.TwitchPinMessage, { messageId })
      .then((res) => {
        if (!res?.ok) failed(res?.error ?? 'unknown error');
      })
      .catch((err: unknown) => failed(err instanceof Error ? err.message : String(err)));
  };

  /** Gives the perk to the earliest viewer line of the stream, once, whether it came before or after the start was noticed. */
  const settleFirstChatter = () => {
    const { perks, liveStream } = get();
    if (liveStream === null) return;
    if (!heard || !sameStream(heard.stream, liveStream)) {
      const line = earliestSince(recent, liveStream, clock);
      if (!line) return;
      heard = { stream: liveStream, line };
    }
    const { line } = heard;
    const first = firstChatterFrom(perks, { id: line.messageId, userLogin: line.login, username: line.login, displayName: line.name }, liveStream, Date.now());
    if (!first) return;
    commit({ ...perks, updatedAt: Date.now(), firstChatter: first });
    log('trigger', `First chatter of the stream: ${first.displayName}`);
    if (perks.settings.pin && first.messageId) pin(first.messageId, first.displayName, false);
  };

  return {
    perks: readLocal(),
    liveStream: null,
    twitchStream: null,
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
      if (patch.enabled) settleFirstChatter();
    },

    onLiveState: (state) => {
      if (state.source) clock = state.source;
      set({ liveStream: state.status === 'live' ? state.startedAt : null });
      settleFirstChatter();
    },

    onStreamStatus: (live, startedAt) => {
      const stream = live && startedAt && startedAt > 0 ? startedAt : null;
      if (live && stream === null) return; // live without a start time: nothing to key it by
      set({ twitchStream: stream, statusKnown: true });
      if (stream !== null) {
        const next = noteLiveStream(get().perks, stream, Date.now());
        if (next !== get().perks) commit(next);
      }
      void get().expireNow();
    },

    onStatusUnknown: () => set({ twitchStream: null, statusKnown: false }),

    onChatMessage: (message) => {
      if (message.isSelf || message.isBroadcaster || message.id?.startsWith('self-')) return;
      const login = loginKey(message.userLogin || message.username);
      const connection = useConnectionStore.getState();
      if (!login || isIgnoredUser(login, connection.twitchChannel?.replace(/^#+/, ''), ...connection.hiddenBots)) return;
      const now = Date.now();
      const name = (message.displayName || message.username || login).trim();
      pushCandidate(recent, { login, name, sentAt: message.sentAtMs ?? now, arrivedAt: now, messageId: message.id }, now);
      settleFirstChatter();
    },

    isShielded: (login) => isFirstChatterShielded(get().perks, login, get().liveStream),

    grantVip: (login, displayName, streams) => {
      commit(grantTimedVip(get().perks, login, displayName, streams, get().twitchStream, Date.now()));
    },

    forgetVip: (login) => {
      const next = dropTimedVip(get().perks, login, Date.now());
      if (next !== get().perks) commit(next);
    },

    renameViewer: (from, to, displayName) => {
      if (heard?.line.login === loginKey(from)) heard = { ...heard, line: { ...heard.line, login: loginKey(to), name: displayName } };
      const next = renameInPerks(get().perks, from, to, displayName, Date.now());
      if (next !== get().perks) commit(next);
    },

    expireNow: async () => {
      if (expiring || !get().statusKnown || !useConnectionStore.getState().twitchConnected) return;
      const due = expiredVips(get().perks, get().twitchStream);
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
