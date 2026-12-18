import { create } from 'zustand';
import { rpc } from '../rpc';
import { Channels } from '../rpc/contracts';
import type { TikTokStatus } from '../rpc/contracts';

/** TikTok LIVE chat reader (read-only): the saved @username and where the connection stands. */
interface TikTokStoreState {
  username: string;
  enabled: boolean;
  status: TikTokStatus;
  busy: boolean;
  /** Last Connect refusal from the host (for example an empty or invalid username). */
  lastError: string | null;
  load: () => Promise<void>;
  connect: (username: string) => Promise<boolean>;
  disconnect: () => Promise<void>;
  setStatus: (status: TikTokStatus) => void;
}

export const useTikTokStore = create<TikTokStoreState>((set) => ({
  username: '',
  enabled: false,
  status: { state: 'idle', username: '' },
  busy: false,
  lastError: null,

  load: async () => {
    try {
      const state = await rpc.invoke(Channels.TikTokGetStatus, undefined);
      set({ username: state.username ?? '', enabled: !!state.enabled, status: state.status ?? { state: 'idle', username: '' } });
    } catch {
      // host not ready: keep the defaults, the status event fills them in
    }
  },

  connect: async (username) => {
    set({ busy: true, lastError: null });
    try {
      const res = await rpc.invoke(Channels.TikTokConnect, { username });
      if (!res.ok) {
        set({ busy: false, lastError: res.error ?? 'invalid-username' });
        return false;
      }
      set({ busy: false, enabled: true, username: res.username ?? username });
      return true;
    } catch {
      set({ busy: false, lastError: 'network' });
      return false;
    }
  },

  disconnect: async () => {
    set({ busy: true });
    try {
      await rpc.invoke(Channels.TikTokDisconnect, undefined);
    } catch {
      // the host stops on its side anyway when it gets the call
    }
    set({ busy: false, enabled: false, status: { state: 'idle', username: '' } });
  },

  setStatus: (status) => set({ status }),
}));

/** True while the TikTok LIVE chat is connected (drives the automatic platform icons in the app). */
export function isTikTokLive(status: TikTokStatus): boolean {
  return status.state === 'live';
}
