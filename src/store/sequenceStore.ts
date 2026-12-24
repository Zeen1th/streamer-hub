import { create } from 'zustand';
import type {
  ActionTrigger,
  ActionTriggerType,
  ChannelPointsRedemption,
  ChatMessage,
  CommandSequence,
  CounterAction,
  ObsAudioSourceInfo,
  ObsAutoDetectResult,
  ObsWebsocketStatus,
  SequenceStep,
  SequenceStepType,
  TwitchFollowEvent,
  TwitchRaidEvent,
  TwitchRewardInfo,
  TwitchWatchStreakEvent,
} from '../rpc/contracts';
import { Channels } from '../rpc/contracts';
import { rpc } from '../rpc';
import {
  DEFAULT_CLIP_ANNOUNCE_MESSAGE,
  DEFAULT_CLIP_FAIL_MESSAGE,
  DEFAULT_CLIP_LENGTH_SECONDS,
  DEFAULT_CLIP_TITLE,
  executeSequence,
  extractCommandArguments,
  extractTargetUsername,
  isSequenceOnCooldown,
  matchesSequenceTrigger,
  replaceSequenceTokens,
  sequenceCallBlockReason,
  type SequenceExecutionContext,
  type SequenceExecutionSinks,
} from '../lib/sequenceRunner';
import { useCounterStore } from './counterStore';
import { useConnectionStore } from './connectionStore';
import { useLogStore } from './logStore';
import { useVoteStore } from './voteStore';
import { useSettingsStore } from './settingsStore';
import { useStatsStore } from './statsStore';
import { userKey } from '../lib/stats';
import { isShielded, protectedUserMessage } from '../lib/shield';
import { resumeTimerAfterGap, shouldFireTimer, TIMER_DEFAULT_INTERVAL_MINUTES, TIMER_DEFAULT_MIN_CHAT_MESSAGES } from '../lib/sequenceTimers';
import { insertIndexForIf, moveStepBlock, reorderStepBlock } from '../lib/stepGroups';
import { useChatterStore } from './chatterStore';
import { usePerksStore } from './perksStore';
import { matchedChatCommand } from '../lib/triggerCommands';
import { duelGameManager } from '../lib/duelGameManager';
import { DEFAULT_OPTION_COLORS } from '../lib/voteRules';
import { evaluatePollOutcome, type PollOutcome } from '../lib/pollOutcome';
import { MessageDeduplicator } from '../lib/autoReplyRules';
import { DEFAULT_CLIP_SKIP_WHO, canSkipClip, clipSkipRule, matchClipSkip } from '../lib/clipSkip';
import { imageSlotOf, nextImageSlot } from '../lib/imageSlots';
import { challengerChanceWithDevLuck, devInDuel } from '../lib/devLuck';
import {
  DEFAULT_VIDEO_APPROVAL,
  DEFAULT_VIDEO_APPROVE_COMMAND,
  DEFAULT_VIDEO_DENY_COMMAND,
  DEFAULT_VIDEO_INPUT,
  DEFAULT_VIDEO_LENGTH_MODE,
  DEFAULT_VIDEO_MAX_SECONDS,
  DEFAULT_VIDEO_MESSAGES,
  DEFAULT_VIDEO_POSITION,
  DEFAULT_VIDEO_SIZE,
  DEFAULT_VIDEO_SKIP_COMMAND,
  DEFAULT_VIDEO_VOLUME,
  matchVideoCommand,
  videoRequestSteps,
} from '../lib/videoQueue';
import { useVideoRequestStore } from './videoRequestStore';
import { useClipRequestStore } from './clipRequestStore';
import {
  DEFAULT_CLIP_REQUEST_CAPTION,
  DEFAULT_CLIP_REQUEST_MESSAGES,
  clipRequestSettings,
  clipRequestSteps,
  matchClipRequestSkip,
} from '../lib/clipRequestQueue';

/** The shoutout clip on screen right now, so chat can skip it. */
let playingClip: { requesterLogin?: string; until: number; endWait?: () => void } | null = null;

interface SequenceState {
  sequences: CommandSequence[];
  lastTriggeredAt: Record<string, number>;
  availableRewards: TwitchRewardInfo[];
  isLoadingRewards: boolean;
  availableObsAudioSources: ObsAudioSourceInfo[];
  obsConnected: boolean;
  obsStatus: ObsWebsocketStatus | null;
  isLoadingObsSources: boolean;
  activeRunningSequenceId: string | null;
  activeRunningStepIndex: number | null;

  hydrate(sequences: CommandSequence[]): void;
  /** Put the saved list back exactly as `next` (used by undo / redo): saves what differs and deletes what is gone. */
  restoreSequences(next: CommandSequence[]): void;
  fetchAvailableRewards(): Promise<void>;
  fetchObsAudioSources(): Promise<void>;
  fetchObsStatus(): Promise<void>;
  connectObs(options?: { host?: string; port?: number; password?: string; autoConnect?: boolean }): Promise<{ ok: boolean; error?: string }>;
  /** Saves "connect automatically" and starts or stops trying right away. */
  setObsAutoConnect(enabled: boolean): Promise<void>;
  disconnectObs(): Promise<void>;
  autoDetectObs(): Promise<ObsAutoDetectResult>;
  setObsConnected(connected: boolean): void;
  add(name?: string, options?: Partial<CommandSequence>): string;
  addSmartModTimeoutPreset(): string;
  addRaidShoutoutPreset(): string;
  addTimeoutDuelPreset(): string;
  update(id: string, patch: Partial<CommandSequence>): void;
  remove(id: string): void;
  addTrigger(sequenceId: string, type: ActionTriggerType, options?: Partial<ActionTrigger>): ActionTrigger;
  updateTrigger(sequenceId: string, triggerId: string, patch: Partial<ActionTrigger>): void;
  removeTrigger(sequenceId: string, triggerId: string): void;
  addStep(sequenceId: string, type: SequenceStepType, options?: Partial<SequenceStep>): SequenceStep;
  updateStep(sequenceId: string, stepId: string, patch: Partial<SequenceStep>): void;
  removeStep(sequenceId: string, stepId: string): void;
  moveStep(sequenceId: string, stepIndex: number, direction: 'up' | 'down'): void;
  reorderSteps(sequenceId: string, fromIndex: number, toIndex: number): void;
  runSequence(id: string, customContext?: Partial<SequenceExecutionContext>): Promise<boolean>;
  handleChannelPointsRedemption(redemption: ChannelPointsRedemption): Promise<boolean>;
  handleChatMessage(message: ChatMessage): Promise<boolean>;
  /** Called every few seconds: runs sequences whose Timer trigger is due. */
  tickTimers(): Promise<void>;
  handleRaid(raid: TwitchRaidEvent): Promise<boolean>;
  handleFollow(follow: TwitchFollowEvent): Promise<boolean>;
  handleWatchStreak(streak: TwitchWatchStreakEvent): Promise<boolean>;
}

/** Who sends a command's chat lines; undefined lets the host use the default sender. */
const commandSender = (sequence: CommandSequence) =>
  sequence.senderRole && sequence.senderRole !== 'default' ? sequence.senderRole : undefined;

const persist = (sequence: CommandSequence) => {
  rpc.invoke(Channels.SequencesSave, { sequence }).catch(() => undefined);
};

export const defaultTriggerForType = (type: ActionTriggerType, options?: Partial<ActionTrigger>): ActionTrigger => {
  const id = crypto.randomUUID();
  switch (type) {
    case 'twitch_follow':
      return {
        id,
        type: 'twitch_follow',
        enabled: true,
        ...options,
      };
    case 'twitch_raid':
      return {
        id,
        type: 'twitch_raid',
        enabled: true,
        minViewers: options?.minViewers ?? 1,
        ...options,
      };
    case 'twitch_chat':
      return {
        id,
        type: 'twitch_chat',
        enabled: true,
        chatCommand: options?.chatCommand ?? '!command',
        matchMode: options?.matchMode ?? 'startsWith',
        ...options,
      };
    case 'twitch_channel_points':
      return {
        id,
        type: 'twitch_channel_points',
        enabled: true,
        rewardId: options?.rewardId ?? '',
        rewardTitle: options?.rewardTitle ?? 'Custom Reward',
        ...options,
      };
    case 'timer':
      return {
        id,
        type: 'timer',
        enabled: true,
        intervalMinutes: options?.intervalMinutes ?? TIMER_DEFAULT_INTERVAL_MINUTES,
        minChatMessages: options?.minChatMessages ?? TIMER_DEFAULT_MIN_CHAT_MESSAGES,
        ...options,
      };
    case 'twitch_watch_streak':
      return {
        id,
        type: 'twitch_watch_streak',
        enabled: true,
        minStreak: options?.minStreak ?? 1,
        ...options,
      };
  }
};

export const normalizeTriggers = (seq: CommandSequence): ActionTrigger[] => {
  if (Array.isArray(seq.triggers)) {
    return seq.triggers;
  }
  const result: ActionTrigger[] = [];
  const triggerType = seq.triggerType;

  if (triggerType === 'channel_points' || triggerType === 'both') {
    if (seq.rewardTitle || seq.rewardId) {
      result.push({
        id: crypto.randomUUID(),
        type: 'twitch_channel_points',
        enabled: true,
        rewardId: seq.rewardId || '',
        rewardTitle: seq.rewardTitle || 'Reward',
      });
    }
  }

  if (triggerType === 'chat' || triggerType === 'both') {
    if (seq.chatTrigger) {
      result.push({
        id: crypto.randomUUID(),
        type: 'twitch_chat',
        enabled: true,
        chatCommand: seq.chatTrigger,
        matchMode: 'startsWith',
      });
    }
  }

  return result;
};

/**
 * Result of the current poll. With `wait`, resolves when a running poll closes (null if it is
 * reset/stopped without closing); otherwise reads the poll as it stands.
 */
const waitForPollOutcome = (wait: boolean): Promise<PollOutcome | null> => {
  const read = () => {
    const poll = useVoteStore.getState().poll;
    return evaluatePollOutcome(poll.options.map((o) => ({ label: o.label, votes: o.votes })));
  };
  const current = useVoteStore.getState().poll;
  if (!wait || current.isEnded) return Promise.resolve(read());
  if (!current.isActive) return Promise.resolve(null);
  return new Promise((resolve) => {
    const unsubscribe = useVoteStore.subscribe((state) => {
      if (state.poll.isEnded) {
        unsubscribe();
        resolve(read());
      } else if (!state.poll.isActive) {
        unsubscribe();
        resolve(null);
      }
    });
  });
};

export const defaultStepForType = (type: SequenceStepType, options?: Partial<SequenceStep>): SequenceStep => {
  const id = crypto.randomUUID();
  switch (type) {
    case 'comment':
      return { id, type: 'comment', commentText: options?.commentText ?? '** This is a comment! **', ...options };
    case 'wait':
      return { id, type: 'wait', waitDuration: 3, waitUnit: 'seconds', ...options };
    case 'chat':
      return { id, type: 'chat', chatMessage: 'Drinking water! Thanks {username} 🥤', ...options };
    case 'counter':
      return { id, type: 'counter', counterAction: 'increase', ...options };
    case 'command':
      return { id, type: 'command', commandTrigger: '!sound', ...options };
    case 'moderation':
      return {
        id,
        type: 'moderation',
        moderationAction: 'smart_timeout',
        targetUser: '{input}',
        durationSeconds: 60,
        reason: 'Channel Points Timeout',
        ...options,
      };
    case 'sound':
      return {
        id,
        type: 'sound',
        soundPath: options?.soundPath ?? '',
        soundVolume: options?.soundVolume ?? 1.0,
        ...options,
      };
    case 'tts':
      return {
        id,
        type: 'tts',
        ttsText: options?.ttsText ?? 'Welcome to the stream {username}!',
        ttsRate: options?.ttsRate ?? 1.0,
        ttsPitch: options?.ttsPitch ?? 1.0,
        ttsVolume: options?.ttsVolume ?? 1.0,
        ...options,
      };
    case 'obs_text':
      return {
        id,
        type: 'obs_text',
        filePath: options?.filePath ?? 'C:\\stream\\latest_follower.txt',
        fileContent: options?.fileContent ?? 'Latest Follower: {username}',
        ...options,
      };
    case 'obs_image':
      return {
        id,
        type: 'obs_image',
        imagePath: options?.imagePath ?? '',
        imageDurationSeconds: options?.imageDurationSeconds ?? 5,
        imagePosition: options?.imagePosition ?? 'center',
        imageAnimation: options?.imageAnimation ?? 'bounce',
        imageScale: options?.imageScale ?? 1.0,
        obsImageDestinationPath: options?.obsImageDestinationPath ?? '',
        // A new step gets its own image source so it never covers another sequence's picture
        imageSlot: options?.imageSlot ?? nextImageSlot(useSequenceStore.getState().sequences),
        ...options,
      };
    case 'clip_create':
      return {
        id,
        type: 'clip_create',
        clipCreateFailMessage: options?.clipCreateFailMessage ?? DEFAULT_CLIP_FAIL_MESSAGE,
        clipTitle: options?.clipTitle ?? DEFAULT_CLIP_TITLE,
        clipAnnounceMessage: options?.clipAnnounceMessage ?? DEFAULT_CLIP_ANNOUNCE_MESSAGE,
        clipLengthSeconds: options?.clipLengthSeconds ?? DEFAULT_CLIP_LENGTH_SECONDS,
        clipHasDelay: options?.clipHasDelay ?? false,
        ...options,
      };
    case 'obs_clip':
      return {
        id,
        type: 'obs_clip',
        clipChannel: options?.clipChannel ?? '{target}',
        clipSelection: options?.clipSelection ?? 'top',
        clipPeriod: options?.clipPeriod ?? 'month',
        clipMaxSeconds: options?.clipMaxSeconds ?? 30,
        clipUseClipLength: options?.clipUseClipLength ?? false,
        clipVolume: options?.clipVolume ?? 0.7,
        clipPosition: options?.clipPosition ?? 'center',
        clipAnimation: options?.clipAnimation ?? 'zoom',
        clipSize: options?.clipSize ?? 50,
        clipShowCaption: options?.clipShowCaption ?? true,
        clipCaption: options?.clipCaption ?? 'Go follow {channel}!',
        clipWaitForEnd: options?.clipWaitForEnd ?? false,
        ...options,
      };
    case 'clip_request': {
      // Chat messages and the caption start in the app language; the streamer can change them
      const lang = useSettingsStore.getState().language === 'ar' ? 'ar' : 'en';
      const s = clipRequestSettings(undefined, lang);
      return {
        id,
        type: 'clip_request',
        clipRequest: {
          input: s.input,
          maxQueue: s.maxQueue,
          maxPerUser: s.maxPerUser,
          maxSeconds: s.maxSeconds,
          channels: s.channels,
          blockedChannels: [],
          userCooldownSeconds: s.userCooldownSeconds,
          globalCooldownSeconds: s.globalCooldownSeconds,
          volume: s.volume,
          position: s.position,
          animation: s.animation,
          size: s.size,
          showCaption: true,
          caption: DEFAULT_CLIP_REQUEST_CAPTION[lang],
          captionPlacement: s.captionPlacement,
          captionBackground: s.captionBackground,
          captionColor: s.captionColor,
          captionOpacity: s.captionOpacity,
          skipCommand: s.skipCommand,
          skipWho: s.skipWho,
          messages: { ...DEFAULT_CLIP_REQUEST_MESSAGES[lang] },
        },
        ...options,
      };
    }
    case 'video_request': {
      // Chat messages start in the app language; the streamer can change them
      const messages = DEFAULT_VIDEO_MESSAGES[useSettingsStore.getState().language === 'ar' ? 'ar' : 'en'];
      return {
        id,
        type: 'video_request',
        videoInput: DEFAULT_VIDEO_INPUT,
        videoApproval: DEFAULT_VIDEO_APPROVAL,
        videoLengthMode: DEFAULT_VIDEO_LENGTH_MODE,
        videoMaxSeconds: DEFAULT_VIDEO_MAX_SECONDS,
        videoVolume: DEFAULT_VIDEO_VOLUME,
        videoPosition: DEFAULT_VIDEO_POSITION,
        videoSize: DEFAULT_VIDEO_SIZE,
        videoQueuedMessage: messages.queued,
        videoWaitingMessage: messages.waiting,
        videoInvalidMessage: messages.invalid,
        videoApprovedMessage: messages.approved,
        videoDeniedMessage: messages.denied,
        videoSkipCommand: DEFAULT_VIDEO_SKIP_COMMAND,
        videoSkipWho: DEFAULT_CLIP_SKIP_WHO,
        videoApproveCommand: DEFAULT_VIDEO_APPROVE_COMMAND,
        videoDenyCommand: DEFAULT_VIDEO_DENY_COMMAND,
        ...options,
      };
    }
    case 'duel':
      return {
        id,
        type: 'duel',
        duelMode: options?.duelMode ?? 'ai_trivia',
        duelOpponent: options?.duelOpponent ?? '{input}',
        duelTimeoutDuration: options?.duelTimeoutDuration ?? 60,
        duelTimerSeconds: options?.duelTimerSeconds ?? 30,
        duelChallengerWinChance: options?.duelChallengerWinChance ?? 50,
        duelBroadcasterMuteSource: options?.duelBroadcasterMuteSource ?? '',
        ...options,
      };
    case 'duel_streamer':
      return {
        id,
        type: 'duel_streamer',
        duelMode: options?.duelMode ?? 'ai_trivia',
        duelOpponent: options?.duelOpponent ?? '{broadcaster}',
        duelTimeoutDuration: options?.duelTimeoutDuration ?? 60,
        duelTimerSeconds: options?.duelTimerSeconds ?? 30,
        duelChallengerWinChance: options?.duelChallengerWinChance ?? 50,
        duelBroadcasterMuteSource: options?.duelBroadcasterMuteSource ?? '',
        duelLanguage: options?.duelLanguage ?? 'auto',
        duelCategory: options?.duelCategory ?? 'general',
        duelInstructions: options?.duelInstructions ?? 'Keep questions simple and focused on popular games like Souls games, Zelda, and Monster Hunter. The answer must be clear, well-known, and 1 to 3 words.',
        duelMessageStart: options?.duelMessageStart ?? '👑 [Streamer Challenge] @{challenger} has challenged Streamer @{streamer}! 🎮 Question: {question} | ⏱️ {timer}s to answer! First to answer wins!',
        duelStreamerWinMessage: options?.duelStreamerWinMessage ?? '👑 Streamer @{streamer} won against @{challenger}! @{challenger} gets timed out for {duration}s! 💀',
        duelStreamerLoseMessage: options?.duelStreamerLoseMessage ?? '💀 Streamer @{streamer} lost against @{challenger}! Streamer is muted in OBS [{source}] for {duration}s! 🔇',
        duelMessageTimeout: options?.duelMessageTimeout ?? "⏰ Time's up! Neither answered! (Answer: {answer}). Streamer is muted for {duration}s and @{challenger} is timed out for {duration}s! 💀",
        ...options,
      };
    case 'poll':
      return {
        id,
        type: 'poll',
        pollAction: options?.pollAction ?? 'start',
        pollQuestion: options?.pollQuestion ?? 'What game should we play next?',
        pollOptions: options?.pollOptions ?? ['Option A', 'Option B'],
        pollDurationSeconds: options?.pollDurationSeconds ?? 60,
        ...options,
      };
    case 'run_sequence':
      return {
        id,
        type: 'run_sequence',
        sequenceId: options?.sequenceId ?? '',
        waitForSequence: options?.waitForSequence ?? true,
        ...options,
      };
    case 'if':
      return {
        id,
        type: 'if',
        ifCondition: options?.ifCondition ?? 'duel_challenger_won',
        ifOption: options?.ifOption ?? '',
        ifThen: options?.ifThen ?? [],
        ifElse: options?.ifElse ?? [],
        ...options,
      };
    case 'mic_mute':
      return {
        id,
        type: 'mic_mute',
        micMuteDurationSeconds: options?.micMuteDurationSeconds ?? 5,
        micMuteSourceName: options?.micMuteSourceName ?? '',
        ...options,
      };
  }
};

class TimedDeduplicator {
  private readonly entries = new Map<string, number>();
  private readonly ttlMs: number;

  constructor(ttlMs = 2500) {
    this.ttlMs = ttlMs;
  }

  isDuplicate(id: string | undefined): boolean {
    if (!id) return false;
    const now = Date.now();
    const prev = this.entries.get(id);
    if (prev && now - prev < this.ttlMs) {
      return true;
    }
    this.entries.set(id, now);
    if (this.entries.size > 200) {
      for (const [k, time] of this.entries.entries()) {
        if (now - time > this.ttlMs) this.entries.delete(k);
      }
    }
    return false;
  }

  clear(): void {
    this.entries.clear();
  }
}

const messageDeduplicator = new MessageDeduplicator(500);
const redemptionDeduplicator = new TimedDeduplicator(2500);

// Timer triggers: when each last ran and how many chat messages had arrived at that moment
const timerRuntime = new Map<string, { lastFiredAt: number; linesAtFire: number; waitingLogged?: boolean }>();
/** When chat went offline (null while connected): timers pause instead of starting over. */
let timersOfflineSince: number | null = null;
/** Every command running right now. Several can run at once (two timers with long waits, for example). */
const runningSequenceIds = new Set<string>();
let chatLineCounter = 0;

/** The host checks first: what the streamer muted themselves is left alone, now and when the time is up. */
async function muteForAWhile(sourceName: string | undefined, durationSeconds: number, streamerMic = false): Promise<boolean> {
  const res = await rpc.invoke(Channels.ObsMuteSource, { sourceName, durationSeconds, streamerMic });
  if (res?.alreadyMuted) {
    useLogStore.getState().addLocal({ kind: 'system', message: `${sourceName ? `"${sourceName}"` : 'The microphone'} was already muted, so it was left alone and stays muted.` });
  }
  return Boolean(res?.ok);
}

export const useSequenceStore = create<SequenceState>((set, get) => ({
  sequences: [],
  lastTriggeredAt: {},
  availableRewards: [],
  isLoadingRewards: false,
  availableObsAudioSources: [],
  obsConnected: false,
  obsStatus: null,
  isLoadingObsSources: false,
  activeRunningSequenceId: null,
  activeRunningStepIndex: null,

  restoreSequences: (next) => {
    const current = get().sequences;
    const before = new Map(current.map((item) => [item.id, JSON.stringify(item)]));
    set({ sequences: next });
    for (const item of next) {
      if (before.get(item.id) !== JSON.stringify(item)) persist(item);
    }
    const keep = new Set(next.map((item) => item.id));
    for (const old of current) {
      if (!keep.has(old.id)) rpc.invoke(Channels.SequencesDelete, { sequenceId: old.id }).catch(() => undefined);
    }
  },

  hydrate: (sequences) => {
    set({
      // Spread first so fields not named below (folder, senderRole and any added later) survive a restart
      sequences: sequences.map((seq) => ({
        ...seq,
        id: seq.id,
        enabled: seq.enabled ?? true,
        name: seq.name || 'New Sequence',
        triggerType: seq.triggerType || 'channel_points',
        rewardTitle: seq.rewardTitle ?? '',
        rewardId: seq.rewardId ?? '',
        chatTrigger: seq.chatTrigger ?? '',
        cooldownSeconds: seq.cooldownSeconds ?? 0,
        steps: Array.isArray(seq.steps) ? seq.steps : [],
        triggers: normalizeTriggers(seq),
      })),
    });
  },

  fetchAvailableRewards: async () => {
    set({ isLoadingRewards: true });
    try {
      const res = await rpc.invoke(Channels.TwitchChannelPointsGetRewards);
      if (res && res.ok && Array.isArray(res.rewards)) {
        set({ availableRewards: res.rewards });
      }
    } catch {
      // Ignored if not connected
    } finally {
      set({ isLoadingRewards: false });
    }
  },

  fetchObsAudioSources: async () => {
    set({ isLoadingObsSources: true });
    try {
      const res = await rpc.invoke(Channels.ObsGetAudioSources);
      if (res && res.ok && Array.isArray(res.sources)) {
        set({
          availableObsAudioSources: res.sources,
          obsConnected: Boolean(res.connected),
        });
      } else if (res) {
        set({ obsConnected: Boolean(res.connected) });
      }
    } catch {
      // Ignored if not connected
    } finally {
      set({ isLoadingObsSources: false });
    }
  },

  fetchObsStatus: async () => {
    try {
      const status = await rpc.invoke(Channels.ObsWebsocketGetStatus);
      if (status) {
        set({
          obsStatus: status,
          obsConnected: Boolean(status.connected),
        });
      }
    } catch {
      // Ignored
    }
  },

  connectObs: async (options) => {
    set({ isLoadingObsSources: true });
    try {
      const res = await rpc.invoke(Channels.ObsWebsocketConnect, options || {});
      await get().fetchObsStatus();
      if (res.ok) {
        await get().fetchObsAudioSources();
      }
      return res;
    } catch (e: any) {
      return { ok: false, error: e?.message || 'Connection failed' };
    } finally {
      set({ isLoadingObsSources: false });
    }
  },

  disconnectObs: async () => {
    try {
      await rpc.invoke(Channels.ObsWebsocketDisconnect);
      set({ obsConnected: false, availableObsAudioSources: [] });
      await get().fetchObsStatus();
    } catch {
      // Ignored
    }
  },

  setObsAutoConnect: async (enabled) => {
    try {
      await rpc.invoke(Channels.ObsWebsocketSetAutoConnect, { enabled });
    } catch {
      // the status below shows what is really saved
    }
    await get().fetchObsStatus();
  },

  autoDetectObs: async () => {
    try {
      return await rpc.invoke(Channels.ObsWebsocketAutoDetect);
    } catch {
      return { found: false, host: '127.0.0.1', port: 4455, authRequired: false };
    }
  },

  setObsConnected: (connected: boolean) => {
    set({ obsConnected: connected });
  },

  add: (name?: string, options?: Partial<CommandSequence>) => {
    const id = crypto.randomUUID();
    const newSequence: CommandSequence = {
      id,
      enabled: true,
      name: name || 'New Action',
      triggerType: 'chat',
      rewardTitle: '',
      rewardId: '',
      chatTrigger: '',
      cooldownSeconds: 0,
      triggers: options?.triggers ?? [],
      steps: options?.steps ?? [],
      ...options,
    };

    set((state) => ({ sequences: [...state.sequences, newSequence] }));
    persist(newSequence);
    return id;
  },

  addSmartModTimeoutPreset: () => {
    const id = crypto.randomUUID();
    const newSequence: CommandSequence = {
      id,
      enabled: true,
      name: 'Timeout Anyone (Even Mods!)',
      triggerType: 'channel_points',
      rewardTitle: 'Timeout A Mod',
      rewardId: '',
      chatTrigger: '!timeoutmod',
      cooldownSeconds: 30,
      triggers: [
        {
          id: crypto.randomUUID(),
          type: 'twitch_chat',
          enabled: true,
          chatCommand: '!timeoutmod',
          matchMode: 'startsWith',
        },
        {
          id: crypto.randomUUID(),
          type: 'twitch_channel_points',
          enabled: true,
          rewardId: '',
          rewardTitle: 'Timeout A Mod',
        },
      ],
      steps: [
        {
          id: crypto.randomUUID(),
          type: 'chat',
          chatMessage: '🚨 Smart Mod Timeout initiated on @{target} by @{username}!',
        },
        {
          id: crypto.randomUUID(),
          type: 'moderation',
          moderationAction: 'smart_timeout',
          targetUser: '{input}',
          durationSeconds: 60,
          reason: 'Channel Points Timeout by {username}',
        },
        {
          id: crypto.randomUUID(),
          type: 'chat',
          chatMessage: '✅ @{target} has been timed out! (Will be safely re-modded if they are a mod).',
        },
      ],
    };

    set((state) => ({ sequences: [...state.sequences, newSequence] }));
    persist(newSequence);
    return id;
  },

  addRaidShoutoutPreset: () => {
    const id = crypto.randomUUID();
    const newSequence: CommandSequence = {
      id,
      enabled: true,
      name: '🎉 Twitch Raid Shoutout & Welcome',
      triggerType: 'chat',
      cooldownSeconds: 10,
      triggers: [
        {
          id: crypto.randomUUID(),
          type: 'twitch_raid',
          enabled: true,
          minViewers: 1,
        },
      ],
      steps: [
        {
          id: crypto.randomUUID(),
          type: 'moderation',
          moderationAction: 'shoutout',
          targetUser: '{raider}',
        },
        {
          id: crypto.randomUUID(),
          type: 'wait',
          waitDuration: 1,
          waitUnit: 'seconds',
        },
        {
          id: crypto.randomUUID(),
          type: 'chat',
          chatMessage: '🎉 Welcome raiders from @{raider}! Thank you for the raid with {viewers} viewers! Check them out at twitch.tv/{raider} 💜',
        },
      ],
    };

    set((state) => ({ sequences: [...state.sequences, newSequence] }));
    persist(newSequence);
    return id;
  },

  addTimeoutDuelPreset: () => {
    const id = crypto.randomUUID();
    const newSequence: CommandSequence = {
      id,
      enabled: true,
      name: '⚔️ Timeout Duel (Random or AI Trivia)',
      triggerType: 'chat',
      cooldownSeconds: 15,
      triggers: [
        {
          id: crypto.randomUUID(),
          type: 'twitch_chat',
          enabled: true,
          chatCommand: '!duel',
          matchMode: 'startsWith',
        },
        {
          id: crypto.randomUUID(),
          type: 'twitch_channel_points',
          enabled: true,
          rewardId: '',
          rewardTitle: 'Timeout Duel',
        },
      ],
      steps: [
        {
          id: crypto.randomUUID(),
          type: 'duel',
          duelMode: 'ai_trivia',
          duelOpponent: '{input}',
          duelTimeoutDuration: 60,
          duelTimerSeconds: 30,
          duelLanguage: 'auto',
          duelCategory: 'general',
          duelInstructions: 'Keep questions simple and focused on popular games like Souls games, Zelda, and Monster Hunter. The answer must be clear, well-known, and 1 to 3 words.',
        },
      ],
    };

    set((state) => ({ sequences: [...state.sequences, newSequence] }));
    persist(newSequence);
    return id;
  },

  update: (id, patch) => {
    set((state) => {
      const next = state.sequences.map((s) => {
        if (s.id !== id) return s;
        const updated = { ...s, ...patch };
        persist(updated);
        return updated;
      });
      return { sequences: next };
    });
  },

  remove: (id) => {
    set((state) => ({
      sequences: state.sequences.filter((s) => s.id !== id),
    }));
    rpc.invoke(Channels.SequencesDelete, { sequenceId: id }).catch(() => undefined);
  },

  addTrigger: (sequenceId, type, options) => {
    const trigger = defaultTriggerForType(type, options);
    set((state) => {
      const next = state.sequences.map((s) => {
        if (s.id !== sequenceId) return s;
        const currentTriggers = s.triggers ?? [];
        const updated = { ...s, triggers: [...currentTriggers, trigger] };
        persist(updated);
        return updated;
      });
      return { sequences: next };
    });
    return trigger;
  },

  updateTrigger: (sequenceId, triggerId, patch) => {
    set((state) => {
      const next = state.sequences.map((s) => {
        if (s.id !== sequenceId) return s;
        const currentTriggers = s.triggers ?? [];
        const updatedTriggers = currentTriggers.map((t) => (t.id === triggerId ? { ...t, ...patch } : t));
        const updated = { ...s, triggers: updatedTriggers };
        persist(updated);
        return updated;
      });
      return { sequences: next };
    });
  },

  removeTrigger: (sequenceId, triggerId) => {
    set((state) => {
      const next = state.sequences.map((s) => {
        if (s.id !== sequenceId) return s;
        const currentTriggers = s.triggers ?? [];
        const updatedTriggers = currentTriggers.filter((t) => t.id !== triggerId);
        const updated = { ...s, triggers: updatedTriggers };
        persist(updated);
        return updated;
      });
      return { sequences: next };
    });
  },

  addStep: (sequenceId, type, options) => {
    const step = defaultStepForType(type, options);
    set((state) => {
      const next = state.sequences.map((s) => {
        if (s.id !== sequenceId) return s;
        // An If snaps in right under the mini game / poll it checks
        const at = step.type === 'if' ? insertIndexForIf(s.steps) : s.steps.length;
        const steps = [...s.steps.slice(0, at), step, ...s.steps.slice(at)];
        const updated = { ...s, steps };
        persist(updated);
        return updated;
      });
      return { sequences: next };
    });
    return step;
  },

  updateStep: (sequenceId, stepId, patch) => {
    set((state) => {
      const next = state.sequences.map((s) => {
        if (s.id !== sequenceId) return s;
        const updatedSteps = s.steps.map((st) => (st.id === stepId ? { ...st, ...patch } : st));
        const updated = { ...s, steps: updatedSteps };
        persist(updated);
        return updated;
      });
      return { sequences: next };
    });
  },

  removeStep: (sequenceId, stepId) => {
    set((state) => {
      const next = state.sequences.map((s) => {
        if (s.id !== sequenceId) return s;
        const updatedSteps = s.steps.filter((st) => st.id !== stepId);
        const updated = { ...s, steps: updatedSteps };
        persist(updated);
        return updated;
      });
      return { sequences: next };
    });
  },

  moveStep: (sequenceId, stepIndex, direction) => {
    set((state) => {
      const seq = state.sequences.find((s) => s.id === sequenceId);
      if (!seq) return state;

      const nextSteps = moveStepBlock(seq.steps, stepIndex, direction);
      if (nextSteps === seq.steps) return state;

      const updated = { ...seq, steps: nextSteps };
      persist(updated);

      return {
        sequences: state.sequences.map((s) => (s.id === sequenceId ? updated : s)),
      };
    });
  },

  reorderSteps: (sequenceId, fromIndex, toIndex) => {
    set((state) => {
      const seq = state.sequences.find((s) => s.id === sequenceId);
      if (!seq) return state;
      const nextSteps = reorderStepBlock(seq.steps, fromIndex, toIndex);
      if (nextSteps === seq.steps) return state;

      const updated = { ...seq, steps: nextSteps };
      persist(updated);

      return {
        sequences: state.sequences.map((s) => (s.id === sequenceId ? updated : s)),
      };
    });
  },

  runSequence: async (id, customContext) => {
    const seq = get().sequences.find((s) => s.id === id);
    if (!seq || !seq.enabled) return false;

    // Prevent re-entrant double execution if this sequence is already running. A video request sequence is the
    // exception: several viewers often ask at once, and the request queue (not the sequence) keeps them in order.
    if (runningSequenceIds.has(id) && videoRequestSteps([seq]).length === 0 && clipRequestSteps([seq]).length === 0) {
      useLogStore.getState().add({ kind: 'trigger', message: `Sequence [${seq.name}] is already running, skipping duplicate trigger.` });
      return false;
    }

    const lastRan = get().lastTriggeredAt[id];
    if (isSequenceOnCooldown(seq, lastRan)) {
      useLogStore.getState().add({ kind: 'cooldown-denied', message: `Sequence [${seq.name}] is on cooldown.` });
      return false;
    }

    runningSequenceIds.add(id);
    set((state) => ({
      activeRunningSequenceId: id,
      activeRunningStepIndex: 0,
      lastTriggeredAt: { ...state.lastTriggeredAt, [id]: Date.now() },
    }));

    const context: SequenceExecutionContext = {
      username: customContext?.username || 'Streamer',
      userLogin: customContext?.userLogin || 'streamer',
      userId: customContext?.userId,
      source: customContext?.source || 'test',
      userInput: customContext?.userInput ?? '',
      raider: customContext?.raider,
      viewers: customContext?.viewers,
      isMod: customContext?.isMod,
      isBroadcaster: customContext?.isBroadcaster,
    };

    try {
      // Called sequences run with the same sinks, but never move the running-step highlight of the one on screen
      const runNested = async (targetId: string, childCtx: SequenceExecutionContext) => {
        const target = get().sequences.find((item) => item.id === targetId);
        if (!target) return null;
        useLogStore.getState().add({ kind: 'trigger', message: `Running sequence [${target.name}] from [${seq.name}]` });
        return executeSequence(target, childCtx, nestedSinks);
      };

      const sinks: SequenceExecutionSinks = {
        sendChatMessage: async (msg) => {
          const res = await rpc.invoke(Channels.TwitchSendChatMessage, { message: msg, senderRole: commandSender(seq) });
          return Boolean(res?.ok);
        },
        executeCounterAction: async (counterId: string, action: CounterAction) => {
          useCounterStore.getState().triggerAction(counterId, action, 'manual');
        },
        // "Run Command" starts the sequence whose chat trigger matches (e.g. !sound)
        executeCommand: async (trigger, childCtx) => {
          const match = get().sequences.find((item) => matchesSequenceTrigger(item, { chatMessage: trigger }));
          if (!match) {
            useLogStore.getState().add({ kind: 'obs-error', message: `Run Command "${trigger}": no sequence has that chat trigger.` });
            return;
          }
          const blocked = sequenceCallBlockReason(match.id, childCtx.callStack?.at(-1) ?? seq.id, { ...childCtx, callStack: childCtx.callStack?.slice(0, -1) });
          if (blocked) {
            useLogStore.getState().add({ kind: 'obs-error', message: `Run Command "${trigger}" skipped, ${blocked}.` });
            return;
          }
          await runNested(match.id, childCtx);
        },
        runSequence: runNested,
        // The first chatter of the stream is shielded from every timeout/ban step until the stream ends
        isModerationProtected: (step, target) =>
          usePerksStore.getState().isShielded(target) ||
          isShielded(
            target,
            {
              roles: {
                moderator: !!step.modProtectedRoles?.includes('moderator'),
                leadModerator: !!step.modProtectedRoles?.includes('lead_moderator'),
                vip: !!step.modProtectedRoles?.includes('vip'),
                subscriber: !!step.modProtectedRoles?.includes('subscriber'),
              },
              names: step.modProtectedUsers ?? [],
            },
            useChatterStore.getState().findKnownChatter(target),
          ),
        stealVip: async (thief, target) => {
          try {
            const res = await rpc.invoke(Channels.TwitchModerationStealVip, { thief, target }, 20_000);
            return { ok: Boolean(res?.ok), error: res?.error ?? undefined, thiefLostMod: !!res?.thiefLostMod };
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : 'RPC_FAILED' };
          }
        },
        onTimedVipGranted: (login, streams) => {
          const known = useChatterStore.getState().findKnownChatter(login);
          usePerksStore.getState().grantVip(login, known?.displayName || login, streams);
        },
        onVipRemoved: (login) => usePerksStore.getState().forgetVip(login),
        executeModerationAction: async (action, target, durationSeconds, reason) => {
          switch (action) {
            case 'smart_timeout': {
              const res = await rpc.invoke(Channels.TwitchModerationSmartTimeout, {
                target,
                durationSeconds,
                reason,
              });
              return { ok: Boolean(res?.ok), wasMod: Boolean(res?.wasMod), error: res?.error };
            }
            case 'timeout': {
              const res = await rpc.invoke(Channels.TwitchModerationTimeout, {
                target,
                durationSeconds,
                reason,
              });
              return { ok: Boolean(res?.ok), error: res?.error };
            }
            case 'ban': {
              const res = await rpc.invoke(Channels.TwitchModerationBan, { target, reason });
              return { ok: Boolean(res?.ok), error: res?.error };
            }
            case 'unban': {
              const res = await rpc.invoke(Channels.TwitchModerationUnban, { target });
              return { ok: Boolean(res?.ok), error: res?.error };
            }
            case 'mod': {
              const res = await rpc.invoke(Channels.TwitchModerationMod, { target });
              return { ok: Boolean(res?.ok), error: res?.error };
            }
            case 'unmod': {
              const res = await rpc.invoke(Channels.TwitchModerationUnmod, { target });
              return { ok: Boolean(res?.ok), error: res?.error };
            }
            case 'vip': {
              const res = await rpc.invoke(Channels.TwitchModerationVip, { target });
              return { ok: Boolean(res?.ok), error: res?.error };
            }
            case 'unvip': {
              const res = await rpc.invoke(Channels.TwitchModerationUnvip, { target });
              return { ok: Boolean(res?.ok), error: res?.error };
            }
            case 'clear_chat': {
              const res = await rpc.invoke(Channels.TwitchModerationClear);
              return { ok: Boolean(res?.ok), error: res?.error };
            }
            case 'shoutout': {
              const res = await rpc.invoke(Channels.TwitchModerationShoutout, { target });
              return { ok: Boolean(res?.ok), error: res?.error };
            }
            default:
              return { ok: false, error: `Unknown moderation action: ${action}` };
          }
        },
        playSound: async (soundPath, volume) => {
          const res = await rpc.invoke(Channels.AudioPlaySound, { soundPath, volume });
          return Boolean(res?.ok);
        },
        speakTts: async (text, voiceName, rate, pitch, volume) => {
          try {
            const res = await rpc.invoke(Channels.AudioSpeakTts, {
              text,
              voiceName: voiceName || undefined,
              rate,
              pitch,
              volume,
            });
            if (res?.ok) {
              // If not played directly by host desktop player, play via WebView2 HTML5 Audio
              if (!res.playedOnHost && res.audioBase64) {
                const audio = new Audio(`data:audio/mp3;base64,${res.audioBase64}`);
                audio.volume = Math.max(0, Math.min(volume ?? 1.0, 1.0));
                await new Promise<void>((resolve) => {
                  audio.onended = () => resolve();
                  audio.onerror = () => resolve();
                  audio.play().catch(() => resolve());
                });
              }
              return true;
            }
          } catch { }

          return false;
        },
        writeObsText: async (filePath, content) => {
          const res = await rpc.invoke(Channels.ObsWrite, { filePath, content });
          return Boolean(res?.ok);
        },
        showObsImage: async (step) => {
          try {
            const res = await rpc.invoke(Channels.ChatOverlayShowImage, {
              imagePath: step.imagePath,
              durationSeconds: step.imageDurationSeconds ?? 5,
              position: step.imagePosition ?? 'center',
              animation: step.imageAnimation ?? 'bounce',
              imageScale: step.imageScale ?? 1.0,
              obsImageDestinationPath: step.obsImageDestinationPath,
              // video files only
              imageVolume: step.imageVolume ?? 1,
              imagePlayFullVideo: step.imagePlayFullVideo ?? false,
              slot: imageSlotOf(step),
            });
            return Boolean(res?.ok);
          } catch {
            return false;
          }
        },
        createClip: async (step, ctx) => {
          try {
            // Twitch needs a few seconds to process the clip, so this call is allowed longer than the usual 8s.
            const res = await rpc.invoke(
              Channels.TwitchCreateClip,
              {
                title: step.clipTitle,
                durationSeconds: step.clipLengthSeconds ?? DEFAULT_CLIP_LENGTH_SECONDS,
                hasDelay: step.clipHasDelay ?? false,
              },
              30_000,
            );
            if (!res?.ok) return { ok: false, error: res?.error ?? 'FAILED' };
            const login = ctx.userLogin || ctx.username;
            const stats = useStatsStore.getState();
            // A test run is not a real viewer: show what the count would be but keep it off the leaderboard.
            const count = ctx.source === 'test'
              ? (stats.allTime[userKey(login)]?.clips ?? 0) + 1
              : stats.recordClip({ login, userId: ctx.userId, name: ctx.username, url: res.url ?? '' });
            return { ok: true, url: res.url ?? '', count };
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : 'RPC_FAILED' };
          }
        },
        showObsClip: async (step, ctx) => {
          try {
            const res = await rpc.invoke(Channels.ChatOverlayShowClip, {
              channel: step.clipChannel ?? '',
              selection: step.clipSelection,
              period: step.clipPeriod,
              maxSeconds: step.clipMaxSeconds,
              useClipLength: step.clipUseClipLength,
              volume: step.clipVolume,
              position: step.clipPosition,
              animation: step.clipAnimation,
              size: step.clipSize,
              showCaption: step.clipShowCaption,
              caption: step.clipCaption,
              captionPlacement: step.clipCaptionPlacement,
              captionBackground: step.clipCaptionBackground,
              captionColor: step.clipCaptionColor,
              captionOpacity: step.clipCaptionOpacity,
            }, 20_000);
            if (res?.ok && clipSkipRule(step).who !== 'off') {
              playingClip = { requesterLogin: ctx.userLogin, until: Date.now() + (res.durationSeconds ?? 60) * 1000 + 2000 };
            }
            return { ok: Boolean(res?.ok), durationSeconds: res?.durationSeconds, error: res?.error ?? undefined };
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : 'RPC_FAILED' };
          }
        },
        requestVideo: (step, ctx, link) => useVideoRequestStore.getState().addFromStep(step, ctx, link),
        requestClip: (step, ctx, said) => useClipRequestStore.getState().request(step, ctx, said),
        language: useSettingsStore.getState().language === 'ar' ? 'ar' : 'en',
        readTextLines: async (path) => {
          try {
            const res = await rpc.invoke(Channels.FilesReadLines, { path });
            return res?.ok ? res.lines ?? [] : [];
          } catch {
            return [];
          }
        },
        waitForClipEnd: (ms) =>
          new Promise<void>((resolve) => {
            const timer = window.setTimeout(resolve, ms);
            if (playingClip) {
              playingClip.endWait = () => {
                window.clearTimeout(timer);
                resolve();
              };
            }
          }),
        executeDuel: async (step, ctx) => {
          const broadcaster = useConnectionStore.getState().twitchChannel?.replace(/^#+/, '');
          const appLang = useSettingsStore.getState().language;
          const resolvedLang =
            step.duelLanguage === 'auto' || !step.duelLanguage
              ? (appLang === 'ar' ? 'ar' : 'en')
              : step.duelLanguage;

          const isStreamerDuel = step.type === 'duel_streamer';
          const defaultOpponent = isStreamerDuel ? (broadcaster || 'Streamer') : (ctx.userInput || '');
          const mode = step.duelMode || 'random';

          // Developer luck: only asked for when the developer plays a coin duel (see src/lib/devLuck.ts)
          let challengerWinChance = step.duelChallengerWinChance ?? 50;
          const challengerLogin = ctx.userLogin || ctx.username;
          const opponentName = extractTargetUsername(replaceSequenceTokens(step.duelOpponent || defaultOpponent, ctx));
          if (mode === 'random' && devInDuel(challengerLogin, opponentName)) {
            try {
              const luck = await rpc.invoke(Channels.DevLuckGet, undefined, 2500);
              challengerWinChance = challengerChanceWithDevLuck(challengerWinChance, challengerLogin, opponentName, luck);
            } catch {
              // normal odds
            }
          }

          const res = await duelGameManager.startDuel({
            challenger: ctx.username,
            opponentRaw: step.duelOpponent || defaultOpponent,
            mode,
            challengerWinChance,
            // Challenging the streamer is what the Streamer 1v1 step is for; viewer duels never include them
            allowBroadcaster: isStreamerDuel,
            isProtected: (user) =>
              usePerksStore.getState().isShielded(user) ||
              isShielded(
                user,
                {
                  roles: {
                    moderator: !!step.duelProtectedRoles?.includes('moderator'),
                    leadModerator: !!step.duelProtectedRoles?.includes('lead_moderator'),
                    vip: !!step.duelProtectedRoles?.includes('vip'),
                    subscriber: !!step.duelProtectedRoles?.includes('subscriber'),
                  },
                  names: step.duelProtectedUsers ?? [],
                },
                useChatterStore.getState().findKnownChatter(user),
              ),
            protectedMessage: step.duelProtectedMessage,
            protectedMessageFor: (user) => protectedUserMessage(user, step.duelProtectedUserMessages),
            broadcasterMuteSource: step.duelBroadcasterMuteSource || '',
            timeoutDuration: step.duelTimeoutDuration ?? 60,
            timerSeconds: step.duelTimerSeconds ?? 30,
            broadcasterName: broadcaster,
            isStreamerDuel,
            streamerWinMessage: step.duelStreamerWinMessage,
            streamerLoseMessage: step.duelStreamerLoseMessage,
            language: resolvedLang,
            category: step.duelCategory,
            customInstructions: step.duelInstructions,
            messageStart: step.duelMessageStart,
            messageWin: step.duelMessageWin,
            messageTimeout: step.duelMessageTimeout,
            sinks: {
              sendChatMessage: async (msg) => {
                await rpc.invoke(Channels.TwitchSendChatMessage, { message: msg, senderRole: commandSender(seq) });
                return true;
              },
              smartModTimeout: async (target, duration, reason) => {
                return await rpc.invoke(Channels.TwitchModerationSmartTimeout, {
                  target,
                  durationSeconds: duration,
                  reason,
                });
              },
              muteStreamerSource: async (sourceName, duration) => {
                return muteForAWhile(sourceName || step.duelBroadcasterMuteSource || undefined, duration, true);
              },
              generateTrivia: async (payload) => {
                return await rpc.invoke(Channels.AiGenerateTrivia, payload);
              },
              log: (kind, msg) => {
                useLogStore.getState().addLocal({ kind: kind as any, message: msg });
              },
            },
          });
          // Feed the Home leaderboards: a finished duel with a winner counts for both players
          void res.outcome?.then((o) => {
            // Duel names are what was typed or a display name: use the chat login so the win lands on the viewer's own row
            const loginOf = (name: string) => useChatterStore.getState().findKnownChatter(name)?.login || name;
            if (o?.kind === 'win') useStatsStore.getState().recordDuel({ winner: loginOf(o.winner), loser: loginOf(o.loser), kind: 'win' });
          });
          return { ok: res.ok, outcome: res.outcome };
        },
        getPollOutcome: (wait) => waitForPollOutcome(wait),
        executePollAction: async (action, question, options, durationSeconds) => {
          const voteStore = useVoteStore.getState();
          if (action === 'start') {
            if (question) voteStore.setTitle(question);
            if (options && options.length > 0) {
              const newPoll = {
                ...voteStore.poll,
                title: question || voteStore.poll.title,
                options: options.map((opt, idx) => ({
                  id: `opt-${idx + 1}`,
                  key: String(idx + 1),
                  label: opt,
                  votes: 0,
                  color: DEFAULT_OPTION_COLORS[idx % DEFAULT_OPTION_COLORS.length],
                })),
              };
              await voteStore.savePoll(newPoll);
            }
            return await voteStore.startPoll(durationSeconds);
          } else if (action === 'end') {
            return await voteStore.endPoll();
          } else if (action === 'reset') {
            return await voteStore.resetVotes();
          }
          return false;
        },
        muteMic: async (durationSeconds, sourceName) => {
          return muteForAWhile(sourceName || undefined, durationSeconds);
        },
        onStepStart: (index) => {
          set({ activeRunningStepIndex: index });
        },
        onStepComplete: () => {
          // step finished
        },
        log: (kind, message) => {
          useLogStore.getState().add({ kind, message });
        },
      };
      const nestedSinks: SequenceExecutionSinks = { ...sinks, onStepStart: undefined, onStepComplete: undefined };
      const result = await executeSequence(seq, context, sinks);

      return result.ok;
    } finally {
      runningSequenceIds.delete(id);
      // Only clear the highlight if no other command took it over while this one ran
      if (get().activeRunningSequenceId === id) {
        set({
          activeRunningSequenceId: null,
          activeRunningStepIndex: null,
        });
      }
    }
  },

  handleChannelPointsRedemption: async (redemption) => {
    if (redemption.id && redemptionDeduplicator.isDuplicate(redemption.id)) {
      return false;
    }
    const semanticKey = `cp:${redemption.rewardId}::${redemption.userId}::${redemption.userInput?.trim() ?? ''}`;
    if (redemptionDeduplicator.isDuplicate(semanticKey)) {
      return false;
    }

    const sequences = get().sequences;
    let handled = false;

    for (const seq of sequences) {
      if (!seq.enabled) continue;
      const matches = matchesSequenceTrigger(seq, {
        customRewardId: redemption.rewardId,
        rewardTitle: redemption.rewardTitle,
        chatMessage: redemption.userInput,
      });

      if (matches) {
        handled = true;
        await get().runSequence(seq.id, {
          username: redemption.userName || redemption.userLogin,
          userLogin: redemption.userLogin,
          userId: redemption.userId,
          source: 'channel_points',
          userInput: redemption.userInput,
        });
      }
    }

    return handled;
  },

  tickTimers: async () => {
    const connection = useConnectionStore.getState();
    const now = Date.now();
    if (!connection.twitchConnected) {
      // Paused while offline; resumed (or started over after a long drop) on reconnect
      if (timersOfflineSince === null) timersOfflineSince = now;
      return;
    }
    const offlineGap = timersOfflineSince === null ? 0 : now - timersOfflineSince;
    timersOfflineSince = null;
    const seen = new Set<string>();
    for (const seq of get().sequences) {
      if (!seq.enabled) continue;
      for (const trigger of normalizeTriggers(seq)) {
        if (trigger.type !== 'timer' || !trigger.enabled) continue;
        seen.add(trigger.id);
        const intervalMinutes = trigger.intervalMinutes ?? TIMER_DEFAULT_INTERVAL_MINUTES;
        const minChatMessages = trigger.minChatMessages ?? TIMER_DEFAULT_MIN_CHAT_MESSAGES;
        let runtime = timerRuntime.get(trigger.id);
        if (!runtime) {
          timerRuntime.set(trigger.id, { lastFiredAt: now, linesAtFire: chatLineCounter });
          continue;
        }
        if (offlineGap > 0) {
          runtime = { ...runtime, lastFiredAt: resumeTimerAfterGap(runtime.lastFiredAt, offlineGap, intervalMinutes, now) };
          timerRuntime.set(trigger.id, runtime);
        }
        const chatLinesSince = chatLineCounter - runtime.linesAtFire;
        const due = shouldFireTimer({ intervalMinutes, minChatMessages, lastFiredAt: runtime.lastFiredAt, now, chatLinesSince });
        if (!due) {
          // Time is up but chat has been too quiet: say so once, so a timer that "never fires" can be explained
          const timeUp = shouldFireTimer({ intervalMinutes, minChatMessages: 0, lastFiredAt: runtime.lastFiredAt, now, chatLinesSince });
          if (timeUp && !runtime.waitingLogged) {
            timerRuntime.set(trigger.id, { ...runtime, waitingLogged: true });
            useLogStore.getState().add({ kind: 'trigger', message: `Timer [${seq.name}] is waiting for chat: ${chatLinesSince}/${minChatMessages} messages since it last ran.` });
          }
          continue;
        }
        timerRuntime.set(trigger.id, { lastFiredAt: now, linesAtFire: chatLineCounter });
        const channel = connection.twitchChannel?.replace(/^#+/, '') || 'Streamer';
        // Not awaited: a timer whose command waits a long time must not hold up the other timers
        void get().runSequence(seq.id, { username: channel, userLogin: channel.toLowerCase(), source: 'timer', userInput: '' });
      }
    }
    // Forget timers that were deleted or switched off
    for (const id of [...timerRuntime.keys()]) if (!seen.has(id)) timerRuntime.delete(id);
  },

  handleChatMessage: async (message) => {
    // Timer triggers only send into a chat that is actually active
    if (!(message.isSelf || message.id?.startsWith('self-'))) chatLineCounter++;

    // Check if chatter (including broadcaster testing or participating) is answering an active timeout trivia duel
    const duelHandled = await duelGameManager.handleChatMessage(message);
    if (duelHandled) return true;

    if (message.isSelf || message.id?.startsWith('self-')) return false;

    if (message.id && messageDeduplicator.isDuplicate(message.id)) {
      return false;
    }

    // If message was generated by a channel points redemption, ignore for sequence triggering (already handled by handleChannelPointsRedemption)
    if (message.customRewardId) {
      return false;
    }

    const sequences = get().sequences;

    // "!so skip" stops the playing shoutout clip and never starts a shoutout itself
    const skipRule = matchClipSkip(sequences, message.message);
    if (skipRule) {
      const login = message.userLogin || message.username;
      const clip = playingClip && playingClip.until > Date.now() ? playingClip : null;
      if (!clip) {
        useLogStore.getState().addLocal({ kind: 'system', message: `${skipRule.command} from ${login}: no clip is playing` });
      } else if (!canSkipClip(skipRule.who, { login, isMod: message.isMod, isBroadcaster: message.isBroadcaster }, clip.requesterLogin)) {
        useLogStore.getState().addLocal({ kind: 'system', message: `${skipRule.command} from ${login} ignored: not allowed to skip this clip` });
      } else {
        playingClip = null;
        clip.endWait?.();
        try {
          await rpc.invoke(Channels.ChatOverlayHideImage, undefined);
        } catch {
          // the clip ends on its own
        }
        useLogStore.getState().addLocal({ kind: 'trigger', message: `Clip skipped by ${login}` });
      }
      return true;
    }

    // Clip requests: the skip command stops the requested clip on screen. Never starts a sequence.
    const clipSkip = matchClipRequestSkip(sequences, message.message);
    if (clipSkip) {
      const login = message.userLogin || message.username;
      const isMod = message.isMod || !!message.isLeadMod;
      const clips = useClipRequestStore.getState();
      const playing = clips.playing;
      if (!playing) {
        useLogStore.getState().addLocal({ kind: 'system', message: `${clipSkip.skipCommand} from ${login}: no requested clip is playing` });
      } else if (!canSkipClip(playing.skipWho, { login, isMod, isBroadcaster: message.isBroadcaster }, playing.requesterLogin)) {
        useLogStore.getState().addLocal({ kind: 'system', message: `${clipSkip.skipCommand} from ${login} ignored: not allowed to skip this clip` });
      } else {
        await clips.skip(login);
      }
      return true;
    }

    // Video requests: skip / approve / deny. Never start a sequence.
    const videoCommand = matchVideoCommand(sequences, message.message);
    if (videoCommand) {
      const login = message.userLogin || message.username;
      const isMod = message.isMod || !!message.isLeadMod;
      const videos = useVideoRequestStore.getState();
      if (videoCommand.action === 'skip') {
        const playing = videos.playing;
        if (!playing) {
          useLogStore.getState().addLocal({ kind: 'system', message: `${videoCommand.settings.skipCommand} from ${login}: no video is playing` });
        } else if (!canSkipClip(playing.skipWho, { login, isMod, isBroadcaster: message.isBroadcaster }, playing.requesterLogin)) {
          useLogStore.getState().addLocal({ kind: 'system', message: `${videoCommand.settings.skipCommand} from ${login} ignored: not allowed to skip this video` });
        } else {
          await videos.skip(login);
        }
      } else if (!isMod && !message.isBroadcaster) {
        useLogStore.getState().addLocal({ kind: 'system', message: `${message.message.trim()} from ${login} ignored: only mods and the streamer can approve or deny videos` });
      } else {
        const done = videoCommand.action === 'approve'
          ? await videos.approve({ nth: videoCommand.nth }, login)
          : await videos.deny({ nth: videoCommand.nth }, login);
        if (!done) {
          useLogStore.getState().addLocal({ kind: 'system', message: `${message.message.trim()} from ${login}: no video request #${videoCommand.nth} is waiting` });
        }
      }
      return true;
    }

    let handled = false;

    for (const seq of sequences) {
      if (!seq.enabled) continue;
      const matches = matchesSequenceTrigger(seq, {
        chatMessage: message.message,
        // "Who can use it" on chat triggers
        sender: {
          isBroadcaster: message.isBroadcaster,
          isMod: message.isMod || !!message.isLeadMod,
          isVip: message.isVip,
          isSubscriber: message.isSubscriber,
        },
      });

      if (matches) {
        handled = true;
        // Everything after the command the viewer actually used ({input}), whichever of the trigger's commands it was
        const command = matchedChatCommand(seq.triggers, message.message) ?? seq.chatTrigger ?? '';
        const userInput = extractCommandArguments(message.message, command);

        await get().runSequence(seq.id, {
          username: message.username,
          // Without the login the run is credited to a made-up "streamer" user (clip counts, stats)
          userLogin: message.userLogin || message.username,
          userId: message.userId,
          source: 'chat',
          userInput,
          isMod: message.isMod || !!message.isLeadMod,
          isVip: message.isVip,
          isSubscriber: message.isSubscriber,
          isBroadcaster: message.isBroadcaster,
        });
      }
    }

    return handled;
  },

  handleRaid: async (raid) => {
    const sequences = get().sequences;
    let handled = false;

    for (const seq of sequences) {
      if (!seq.enabled) continue;
      const matches = matchesSequenceTrigger(seq, { raid });

      if (matches) {
        handled = true;
        await get().runSequence(seq.id, {
          username: raid.fromUserName || raid.fromUserLogin,
          userLogin: raid.fromUserLogin,
          userId: raid.fromUserId,
          source: 'raid',
          raider: raid.fromUserName || raid.fromUserLogin,
          viewers: raid.viewers,
          userInput: `@${raid.fromUserName || raid.fromUserLogin}`,
        });
      }
    }

    return handled;
  },

  handleFollow: async (follow) => {
    const sequences = get().sequences;
    let handled = false;

    for (const seq of sequences) {
      if (!seq.enabled) continue;
      const matches = matchesSequenceTrigger(seq, { follow });

      if (matches) {
        handled = true;
        await get().runSequence(seq.id, {
          username: follow.userName || follow.userLogin,
          userLogin: follow.userLogin,
          userId: follow.userId,
          source: 'follow',
          userInput: `@${follow.userName || follow.userLogin}`,
        });
      }
    }

    return handled;
  },

  handleWatchStreak: async (event) => {
    const sequences = get().sequences;
    let handled = false;

    for (const seq of sequences) {
      if (!seq.enabled) continue;
      const matches = matchesSequenceTrigger(seq, {
        watchStreak: {
          userId: event.userId,
          userName: event.userName,
          userLogin: event.userLogin,
          streak: event.streak,
          message: event.message,
        },
      });

      if (matches) {
        handled = true;
        await get().runSequence(seq.id, {
          username: event.userName || event.userLogin,
          userLogin: event.userLogin,
          userId: event.userId,
          source: 'watch_streak',
          streak: event.streak,
          userInput: event.message || '',
        });
      }
    }

    return handled;
  },
}));
