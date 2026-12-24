import { create } from 'zustand';
import type { SequenceStep, VideoEndReason } from '../rpc/contracts';
import { Channels } from '../rpc/contracts';
import { rpc } from '../rpc';
import { t } from '../i18n/translations';
import { useChatterStore } from './chatterStore';
import { useConnectionStore } from './connectionStore';
import { useLogStore } from './logStore';
import { useSettingsStore } from './settingsStore';
import type { SequenceExecutionContext } from '../lib/sequenceRunner';
import { parseTwitchClipLink } from '../lib/twitchClipLink';
import {
  CLIP_REQUEST_GAP_MS,
  EMPTY_CLIP_COOLDOWNS,
  addClipRequest,
  buildClipRequest,
  checkClipCooldown,
  checkClipDetails,
  checkClipRoom,
  clearClipQueue,
  clipPlaySeconds,
  clipRequestMessageTemplate,
  clipRequestSettings,
  clipSafetyDeadline,
  fillClipRequestMessage,
  finishClip,
  moveClipRequest,
  pauseClipQueue,
  recordClipCooldown,
  removeClipRequest,
  restoreClipQueue,
  resumeClipQueue,
  skipClip,
  startNextClip,
  type ClipCooldowns,
  type ClipQueueState,
  type ClipRequest,
  mayRequestClip,
  type ClipRequestMessageKind,
  type ClipRequester,
  type PlayingClipRequest,
  type TwitchClipDetails,
} from '../lib/clipRequestQueue';

/*
 * Viewer Twitch clip requests: what waits, what is on screen, and the cooldowns. The rules live in
 * lib/clipRequestQueue (tested); this store talks to Twitch (through the host), chat, the log and the clip request
 * browser source. The queue is saved in the page storage so it survives a restart.
 */

const STORAGE_KEY = 'streamer-hub-clip-requests-v1';

export interface ClipRequestOutcome {
  kind: ClipRequestMessageKind;
  /** The chat reply, placeholders filled (the runner fills sequence tokens and posts it). Empty = say nothing. */
  message: string;
  position?: number;
  title?: string;
}

interface ClipRequestState extends ClipQueueState {
  /** The clip request browser source was not open when a clip should have started; the queue waits for it. */
  overlayMissing: boolean;
  cooldowns: ClipCooldowns;

  /** A clip request command took a chat line (or a reward's text). Checks it, asks Twitch, and queues it. */
  request(step: SequenceStep, ctx: SequenceExecutionContext, said: string): Promise<ClipRequestOutcome>;
  remove(id: string, by: string): void;
  move(id: string, delta: number): void;
  clear(by: string): void;
  /** Stops the clip on screen and plays the next one. */
  skip(by: string): Promise<PlayingClipRequest | null>;
  pause(by: string): Promise<void>;
  resume(by: string): void;
  /** The overlay says the clip is over. */
  handleEnded(requestId: string, reason: VideoEndReason | string): void;
  /** Starts the next clip when nothing is playing. */
  playNext(): Promise<void>;
}

let safetyTimer: ReturnType<typeof setTimeout> | undefined;
let gapTimer: ReturnType<typeof setTimeout> | undefined;

const log = (kind: 'trigger' | 'system' | 'obs-ok' | 'obs-error', message: string) =>
  useLogStore.getState().addLocal({ kind, message: `[Clip requests] ${message}` });

const appLanguage = (): 'en' | 'ar' => (useSettingsStore.getState().language === 'ar' ? 'ar' : 'en');

async function sendChat(text: string): Promise<void> {
  if (!text.trim()) return;
  try {
    await rpc.invoke(Channels.TwitchSendChatMessage, { message: text });
  } catch {
    // chat being down never blocks the queue
  }
}

function loadSaved(): ClipQueueState {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    return restoreClipQueue(raw ? JSON.parse(raw) : null);
  } catch {
    return restoreClipQueue(null);
  }
}

const queueOf = (s: ClipQueueState): ClipQueueState => ({ queue: s.queue, playing: s.playing, paused: s.paused });

async function lookupClip(slug: string): Promise<{ clip?: TwitchClipDetails; error?: string }> {
  try {
    // Twitch normally answers in well under a second; the viewer's reply waits for it
    const res = await rpc.invoke(Channels.ClipRequestLookup, { slug }, 10_000);
    if (!res?.ok || !res.clip) return { error: res?.error ?? 'LOOKUP_FAILED' };
    const c = res.clip;
    return {
      clip: {
        id: c.id,
        title: c.title?.trim() || c.id,
        broadcasterId: c.broadcasterId ?? undefined,
        broadcasterName: c.broadcasterName || c.broadcasterLogin || '?',
        broadcasterLogin: c.broadcasterLogin ?? undefined,
        isOwnChannel: Boolean(c.isOwnChannel),
        creatorName: c.creatorName ?? undefined,
        durationSeconds: Number(c.durationSeconds) || 0,
        thumbnailUrl: c.thumbnailUrl ?? undefined,
        viewCount: c.viewCount,
      },
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * The viewer's roles. A chat command carries them; a channel point redemption does not, so they come from that viewer's
 * latest chat line. The text of a redemption is a chat line too and can arrive a moment after it, hence the second look.
 */
async function requesterRoles(ctx: SequenceExecutionContext, login: string, needed: boolean): Promise<ClipRequester> {
  const fromCtx = { login, isMod: ctx.isMod, isVip: ctx.isVip, isSubscriber: ctx.isSubscriber, isBroadcaster: Boolean(ctx.isBroadcaster) };
  if (ctx.source === 'chat' || ctx.source === 'test' || !needed) return fromCtx;
  if (login === useConnectionStore.getState().twitchChannel?.replace(/^#+/, '').toLowerCase()) return { ...fromCtx, isBroadcaster: true };
  const known = () => {
    const chatters = useChatterStore.getState().chatters;
    return (ctx.userId ? chatters[ctx.userId] : undefined) ?? Object.values(chatters).find((c) => c.login === login);
  };
  const since = Date.now() - 5_000;
  if ((known()?.lastSeen ?? 0) < since) await new Promise((resolve) => setTimeout(resolve, 1_500));
  const chatter = known();
  return { ...fromCtx, isMod: Boolean(ctx.isMod || chatter?.isMod || chatter?.isLeadMod), isVip: Boolean(chatter?.isVip), isSubscriber: Boolean(chatter?.isSubscriber) };
}

export const useClipRequestStore = create<ClipRequestState>((set, get) => {
  const armSafetyTimer = (playing: PlayingClipRequest) => {
    if (safetyTimer) clearTimeout(safetyTimer);
    const wait = Math.max(0, clipSafetyDeadline(playing) - Date.now());
    safetyTimer = setTimeout(() => {
      safetyTimer = undefined;
      if (get().playing?.id !== playing.id) return;
      log('obs-error', `"${playing.title}" never reported its end; moving on to the next clip.`);
      get().handleEnded(playing.id, 'timeout');
    }, wait);
  };
  const stopTimers = () => {
    if (safetyTimer) clearTimeout(safetyTimer);
    safetyTimer = undefined;
  };
  const stopOverlay = async (requestId: string) => {
    try {
      await rpc.invoke(Channels.ClipRequestStop, { requestId });
    } catch {
      // the overlay stops it by itself when its time is up
    }
  };

  return {
    ...loadSaved(),
    overlayMissing: false,
    cooldowns: EMPTY_CLIP_COOLDOWNS,

    request: async (step, ctx, said) => {
      const config = step.clipRequest;
      const lang = appLanguage();
      const settings = clipRequestSettings(config, lang);
      const username = ctx.username || ctx.userLogin || 'viewer';
      const login = (ctx.userLogin || ctx.username || 'viewer').toLowerCase();
      const who = await requesterRoles(ctx, login, settings.allowedRoles !== null);
      const reply = (kind: ClipRequestMessageKind, values: Omit<Parameters<typeof fillClipRequestMessage>[1], 'username'> = {}): ClipRequestOutcome => ({
        kind,
        message: fillClipRequestMessage(clipRequestMessageTemplate(config, kind, lang), { username, ...values }).trim(),
        position: values.position,
        title: values.title,
      });
      // Taken before the Twitch lookup, so a slow answer does not move the viewer down the line
      const requestedAt = Date.now();

      if (!mayRequestClip(settings, who)) {
        const roles = (settings.allowedRoles ?? []).map((role) => t(lang, `clipreq.role.${role}`)).join(lang === 'ar' ? '، ' : ', ');
        log('system', `${username} may not request clips (allowed: ${settings.allowedRoles?.join(', ') || 'only the streamer'}).`);
        return reply('notAllowed', { roles: roles || t(lang, 'clipreq.queue.streamer') });
      }

      const cooldown = checkClipCooldown(get().cooldowns, settings, who, requestedAt);
      if (!cooldown.ok) {
        log('system', `${username} is on cooldown (${cooldown.seconds}s left).`);
        return reply('cooldown', { seconds: cooldown.seconds });
      }

      const link = parseTwitchClipLink(said);
      if (!link) {
        log('system', `${username} sent no Twitch clip link ("${said}").`);
        return reply('invalid');
      }

      const room = checkClipRoom(queueOf(get()), settings, who);
      if (!room.ok) {
        log('system', `${username}'s clip refused: ${room.reason === 'queueFull' ? 'the queue is full' : 'they have the most clips allowed'}.`);
        return reply(room.reason, { max: room.max });
      }

      const found = await lookupClip(link.slug);
      if (!found.clip) {
        const missing = found.error === 'NOT_FOUND';
        log(missing ? 'system' : 'obs-error', missing ? `Clip ${link.slug} from ${username} does not exist or was deleted.` : `Could not look up clip ${link.slug} (${found.error}).`);
        return reply(missing ? 'notFound' : 'lookupFailed');
      }
      const clip = found.clip;

      // Checked again: the queue may have filled while Twitch answered
      const details = checkClipDetails(queueOf(get()), settings, clip);
      const roomNow = checkClipRoom(queueOf(get()), settings, who);
      const refusal = !details.ok ? details : !roomNow.ok ? roomNow : null;
      if (refusal && !refusal.ok) {
        log('system', `"${clip.title}" (${clip.broadcasterName}) from ${username} refused: ${refusal.reason}.`);
        return reply(refusal.reason, { title: clip.title, channel: clip.broadcasterName, max: refusal.max });
      }

      const request = buildClipRequest(clip, settings, clipRequestMessageTemplate(config, 'playing', lang), {
        id: crypto.randomUUID(),
        username,
        login,
        at: requestedAt,
      });
      const added = addClipRequest(queueOf(get()), request);
      set({ ...added.state, cooldowns: ctx.source === 'test' ? get().cooldowns : recordClipCooldown(get().cooldowns, login, Date.now()) });
      log('trigger', `${username} asked for "${request.title}" from ${request.channel} (#${added.position}).`);
      void get().playNext();
      return reply('queued', { title: request.title, channel: request.channel, position: added.position });
    },

    remove: (id, by) => {
      const res = removeClipRequest(queueOf(get()), id);
      if (!res.request) return;
      set(res.state);
      log('trigger', `${by} removed "${res.request.title}" from ${res.request.requestedBy}.`);
    },

    move: (id, delta) => set(moveClipRequest(queueOf(get()), id, delta)),

    clear: (by) => {
      const res = clearClipQueue(queueOf(get()));
      if (res.removed === 0) return;
      set(res.state);
      log('trigger', `${by} cleared ${res.removed} waiting clip${res.removed === 1 ? '' : 's'}.`);
    },

    skip: async (by) => {
      const res = skipClip(queueOf(get()));
      if (!res.skipped) return null;
      stopTimers();
      set(res.state);
      log('trigger', `${by} skipped "${res.skipped.title}" from ${res.skipped.requestedBy}.`);
      await stopOverlay(res.skipped.id);
      void get().playNext();
      return res.skipped;
    },

    pause: async (by) => {
      if (get().paused) return;
      const res = pauseClipQueue(queueOf(get()));
      stopTimers();
      if (gapTimer) clearTimeout(gapTimer);
      gapTimer = undefined;
      set(res.state);
      log('trigger', `${by} paused clip requests${res.stopped ? `; "${res.stopped.title}" goes back to the front` : ''}.`);
      if (res.stopped) await stopOverlay(res.stopped.id);
    },

    resume: (by) => {
      if (get().paused) {
        set(resumeClipQueue(queueOf(get())));
        log('trigger', `${by} resumed clip requests.`);
      }
      void get().playNext();
    },

    handleEnded: (requestId, reason) => {
      const res = finishClip(queueOf(get()), requestId);
      if (!res.finished) return;
      stopTimers();
      set(res.state);
      const why = reason === 'error' ? 'could not play' : reason === 'timeout' ? 'timed out' : 'finished';
      log(reason === 'error' ? 'obs-error' : 'obs-ok', `"${res.finished.title}" from ${res.finished.requestedBy} ${why}.`);
      // A short gap so the leaving animation of this clip does not cut into the next one
      if (gapTimer) clearTimeout(gapTimer);
      gapTimer = setTimeout(() => {
        gapTimer = undefined;
        void get().playNext();
      }, CLIP_REQUEST_GAP_MS);
    },

    playNext: async () => {
      if (gapTimer) return; // the gap after a clip is running; it starts the next one
      const res = startNextClip(queueOf(get()), Date.now());
      if (!res.started) return;
      const started = res.started;
      set({ ...res.state, overlayMissing: false });
      let ok = false;
      let error: string | null | undefined;
      try {
        const sent = await rpc.invoke(
          Channels.ClipRequestShow,
          {
            requestId: started.id,
            clipId: started.slug,
            title: started.title,
            channel: started.channel,
            durationSeconds: clipPlaySeconds(started),
            volume: started.look.volume,
            position: started.look.position,
            animation: started.look.animation,
            size: started.look.size,
            caption: started.caption,
            captionPlacement: started.look.captionPlacement,
            captionBackground: started.look.captionBackground,
            captionColor: started.look.captionColor,
            captionOpacity: started.look.captionOpacity,
            thumbnailUrl: started.thumbnailUrl ?? null,
          },
          // the host asks Twitch for the best quality file first
          20_000,
        );
        ok = Boolean(sent?.ok);
        error = sent?.error;
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      if (get().playing?.id !== started.id) return; // skipped or paused while it was being sent
      if (!ok) {
        // Put it back at the front: it plays once the browser source is open again
        const { startedAt: _startedAt, ...request } = started;
        void _startedAt;
        set((s) => ({ playing: null, queue: [request as ClipRequest, ...s.queue], overlayMissing: error === 'NO_OVERLAY' }));
        log(
          'obs-error',
          error === 'NO_OVERLAY'
            ? `"${started.title}" is waiting: the clip request browser source is not open in OBS. Add it, then press Play.`
            : `"${started.title}" could not be sent to the overlay (${error ?? 'unknown'}).`,
        );
        return;
      }
      log('obs-ok', `Playing "${started.title}" from ${started.channel}, asked by ${started.requestedBy}.`);
      armSafetyTimer(started);
      await sendChat(fillClipRequestMessage(started.playingMessage, { username: started.requestedBy, title: started.title, channel: started.channel, creator: started.creator }));
    },
  };
});

// Saved on every change, so the queue is still there after a restart
useClipRequestStore.subscribe((state, prev) => {
  if (state.queue === prev.queue && state.playing === prev.playing && state.paused === prev.paused) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(queueOf(state)));
  } catch {
    // storage full or blocked: the queue still works for this session
  }
});
