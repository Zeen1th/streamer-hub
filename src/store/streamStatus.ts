import { rpc } from '../rpc';
import { Channels, Events, type ObsStreamInfo } from '../rpc/contracts';
import { createLiveTracker, type LiveState } from '../lib/liveTracker';
import { useConnectionStore } from './connectionStore';
import { useStatsStore } from './statsStore';
import { usePerksStore } from './perksStore';

/*
 * Tells the stats and the perks when the channel goes live. OBS says so the moment Start Streaming works; Twitch is asked
 * every half minute and also announces it, for streams that do not come from this OBS. liveTracker.ts weighs the two.
 */

const POLL_MS = 30_000;
/** A chat connection that comes back this soon still counts as watching since before. */
const CHAT_BLIP_MS = 60_000;

const tracker = createLiveTracker();

function publish(state: LiveState) {
  useStatsStore.getState().setStreamStatus(state.status, state.startedAt ?? undefined, state.source ?? undefined);
  usePerksStore.getState().onLiveState(state);
}

function onObs(stream: ObsStreamInfo | undefined) {
  if (!stream) return;
  publish(tracker.obs({ live: stream.live ?? null, startedAt: stream.startedAt, fresh: stream.fresh }, Date.now()));
}

function onTwitch(live: boolean, startedAtText: string | null | undefined) {
  const parsed = startedAtText ? Date.parse(startedAtText) : NaN;
  const startedAt = Number.isFinite(parsed) ? parsed : null;
  publish(tracker.twitch(live, startedAt, Date.now()));
  usePerksStore.getState().onStreamStatus(live, startedAt ?? undefined);
}

async function poll() {
  if (!useConnectionStore.getState().twitchConnected) return;
  try {
    const res = await rpc.invoke(Channels.TwitchGetStreamStatus, undefined, 20_000);
    // A failed question says nothing about the stream: keep counting as before
    if (!res.ok || !useConnectionStore.getState().twitchConnected) return;
    onTwitch(!!res.live, res.startedAt);
  } catch {
    // network trouble: leave the last known state
  }
}

let started = false;

export function startStreamStatusPolling() {
  if (started) return;
  started = true;
  let watching: number | null = null;
  let lostAt = 0;
  const watch = () => {
    // "Watching since": a stream that started before this moment credits nobody, so no false firsts
    if (watching === null || Date.now() - lostAt > CHAT_BLIP_MS) watching = Date.now();
    useStatsStore.getState().markWatching(watching);
  };
  if (useConnectionStore.getState().twitchConnected) watch();
  useConnectionStore.subscribe((state, prev) => {
    if (state.twitchConnected && !prev.twitchConnected) {
      watch();
      void poll();
    }
    if (!state.twitchConnected && prev.twitchConnected) {
      lostAt = Date.now();
      useStatsStore.getState().markWatching(null);
      publish(tracker.twitchLost());
      usePerksStore.getState().onStatusUnknown();
    }
  });

  rpc.on(Events.ObsStreamChanged, (stream) => {
    onObs(stream);
    void poll();
  });
  rpc.on(Events.TwitchStreamLive, (event) => onTwitch(event.live, event.startedAt));
  // OBS may have connected before this page was listening
  void rpc.invoke(Channels.ObsWebsocketGetStatus).then((status) => onObs(status?.stream)).catch(() => undefined);

  window.setInterval(() => void poll(), POLL_MS);
  void poll();
}
