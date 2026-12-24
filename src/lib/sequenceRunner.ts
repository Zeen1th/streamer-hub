import type { DuelOutcome } from './duelGameManager.ts';
import { chatMessageMatchesTrigger } from './triggerCommands.ts';
import type { PollOutcome } from './pollOutcome.ts';
import { protectedUserMessage } from './shield.ts';
import { LineDeck, linesFromText } from './randomLine.ts';
import { parseYouTubeLink, type YouTubeLink } from './youtubeLink.ts';
import { fillVideoMessage, videoMessageTemplate, videoRequestSettings } from './videoQueue.ts';

/** One deck per chat step, so "one random line" does not repeat a line until all were sent. */
const chatLineDeck = new LineDeck();
import type { ActionTrigger, CommandSequence, CounterAction, LogKind, ModerationAction, SequenceIfCondition, SequenceStep } from '../rpc/contracts';

export interface SequenceExecutionContext {
  username: string;
  userLogin?: string;
  userId?: string;
  source: 'channel_points' | 'chat' | 'raid' | 'follow' | 'watch_streak' | 'timer' | 'test';
  userInput?: string;
  raider?: string;
  viewers?: number;
  streak?: number;
  broadcasterName?: string;
  /** Set by a Create Clip step for the steps after it ({clip_url}, {clip_count}). */
  clipUrl?: string;
  clipCount?: number;
  /** Ids of the sequences that are calling this one (innermost last). Guards against loops. */
  callStack?: string[];
  /** The chatter's roles, when the run came from chat (clip requests check them, and let mods and the streamer skip cooldowns). */
  isMod?: boolean;
  isVip?: boolean;
  isSubscriber?: boolean;
  isBroadcaster?: boolean;
}

/** Chat reply when a Create Clip step fails and the sequence stops. */
/** Twitch credits every clip to the streamer, so the title is where the viewer's name goes. */
export const DEFAULT_CLIP_TITLE = 'Clipped by {username}';
export const DEFAULT_CLIP_LENGTH_SECONDS = 30;

/** Posted in chat when a Create Clip step makes a clip. */
export const DEFAULT_CLIP_ANNOUNCE_MESSAGE = '🎬 @{username} clipped that! Clip #{clip_count}: {clip_url}';

/** True when a step after `index` (in these steps or inside an If branch) already posts the clip link itself. */
export function laterStepPostsClip(steps: SequenceStep[], index: number): boolean {
  const posts = (step: SequenceStep): boolean =>
    (step.type === 'chat' && /\{clip_(?:url|count)\}/i.test(step.chatMessage ?? '')) ||
    (step.ifThen ?? []).some(posts) ||
    (step.ifElse ?? []).some(posts);
  return steps.slice(index + 1).some(posts);
}

export const DEFAULT_CLIP_FAIL_MESSAGE = '@{username} could not clip that right now. Is the stream live?';

/** A sequence may call another, which may call another... but no deeper than this. */
export const MAX_SEQUENCE_CALL_DEPTH = 5;

export interface SequenceExecutionSinks {
  sendChatMessage?: (message: string) => Promise<boolean>;
  executeCounterAction?: (counterId: string, action: CounterAction) => Promise<void>;
  executeCommand?: (trigger: string, ctx: SequenceExecutionContext) => Promise<void>;
  executeModerationAction?: (
    action: ModerationAction,
    target: string,
    durationSeconds?: number,
    reason?: string,
  ) => Promise<{ ok: boolean; wasMod?: boolean; error?: string }>;
  /** Is this viewer shielded from the step's timeout/ban? */
  isModerationProtected?: (step: SequenceStep, target: string) => boolean;
  /** Steal VIP: the thief takes the target's VIP badge (the host checks both and does the swap). */
  stealVip?: (thief: string, target: string) => Promise<{ ok: boolean; error?: string | null; thiefLostMod?: boolean }>;
  /** A VIP was given by a step that limits it to a number of streams. */
  onTimedVipGranted?: (login: string, streams: number) => void;
  /** A VIP was taken away by a step (Remove VIP, or stolen): forget any stream limit it had. */
  onVipRemoved?: (login: string) => void;
  playSound?: (soundPath: string, volume?: number) => Promise<boolean>;
  speakTts?: (
    text: string,
    voice?: string,
    rate?: number,
    pitch?: number,
    volume?: number,
  ) => Promise<boolean>;
  writeObsText?: (filePath: string, content: string) => Promise<boolean>;
  showObsImage?: (step: SequenceStep, ctx: SequenceExecutionContext) => Promise<boolean>;
  /** Makes a clip of the live channel and credits it to the viewer in `ctx`. `count` is that viewer's total clips. */
  createClip?: (step: SequenceStep, ctx: SequenceExecutionContext) => Promise<{ ok: boolean; url?: string; count?: number; error?: string }>;
  /** Plays a clip from `step.clipChannel` (tokens already resolved). `ok: false` (no clips, unknown channel, Twitch down) is logged and the sequence continues. */
  showObsClip?: (step: SequenceStep, ctx: SequenceExecutionContext) => Promise<{ ok: boolean; durationSeconds?: number; error?: string }>;
  /** Reads a text file's non-empty lines (chat step "one random line" from a .txt file). */
  readTextLines?: (path: string) => Promise<string[]>;
  /**
   * Takes a viewer's YouTube video request (the link is already checked): it waits for approval or joins the play
   * queue. `title` is the video's title (or its id when YouTube did not say). `position` is its place in that list.
   */
  requestVideo?: (
    step: SequenceStep,
    ctx: SequenceExecutionContext,
    link: YouTubeLink,
  ) => Promise<{ ok: boolean; status?: 'waiting' | 'queued'; position?: number; title?: string; error?: string }>;
  /**
   * Takes a viewer's Twitch clip request (`said` = the text with the link). Checks the command's rules, looks the clip
   * up and queues it. `message` is the chat reply (empty = say nothing).
   */
  requestClip?: (step: SequenceStep, ctx: SequenceExecutionContext, said: string) => Promise<{ kind: string; message: string; position?: number; title?: string }>;
  /** App language, for the default chat messages of steps that never set their own. */
  language?: 'en' | 'ar';
  /** Waits for the clip just shown to end; resolves early when chat skips it. Falls back to a plain wait. */
  waitForClipEnd?: (ms: number) => Promise<void>;
  executeDuel?: (
    step: SequenceStep,
    ctx: SequenceExecutionContext,
  ) => Promise<boolean | { ok: boolean; outcome?: Promise<DuelOutcome | null> }>;
  /** Result of the most recent poll. `wait` = the poll is still running, resolve once it closes. */
  /** Run another sequence (ignores its own enabled switch and cooldown). Null = no sequence with that id. */
  runSequence?: (sequenceId: string, ctx: SequenceExecutionContext) => Promise<SequenceExecutionResult | null>;
  getPollOutcome?: (wait: boolean) => Promise<PollOutcome | null>;
  executePollAction?: (
    action: 'start' | 'end' | 'reset',
    question?: string,
    options?: string[],
    durationSeconds?: number,
  ) => Promise<boolean>;
  muteMic?: (durationSeconds: number, sourceName?: string) => Promise<boolean>;
  delay?: (ms: number) => Promise<void>;
  onStepStart?: (stepIndex: number, step: SequenceStep) => void;
  onStepComplete?: (stepIndex: number, step: SequenceStep) => void;
  log?: (kind: LogKind, message: string) => void;
}

export interface SequenceExecutionResult {
  ok: boolean;
  executedSteps: number;
  error?: string;
}

export function extractCommandArguments(messageText: string, trigger: string): string {
  const trimmedMsg = messageText.trim();
  const trimmedTrigger = trigger.trim();
  if (trimmedTrigger && trimmedMsg.toLowerCase().startsWith(trimmedTrigger.toLowerCase())) {
    return trimmedMsg.slice(trimmedTrigger.length).trim();
  }
  return trimmedMsg;
}

export function extractTargetUsername(input?: string): string {
  if (!input) return '';
  const trimmed = input.trim();
  const firstToken = trimmed.split(/\s+/)[0] || '';
  return firstToken.replace(/^[@#!]+/, '').replace(/[,:;.!?]+$/, '');
}

/** Most usernames a single timeout step may hit when it is set to several viewers. */
export const MAX_MODERATION_TARGETS = 10;

/** Every distinct username in the text ("@a @b, c"), in order, at most `max`. */
export function extractTargetUsernames(input: string | undefined, max: number): string[] {
  if (!input) return [];
  const names: string[] = [];
  for (const token of input.trim().split(/[\s,،]+/)) {
    const name = token.replace(/^[@#!]+/, '').replace(/[,:;.!?]+$/, '');
    if (!name || names.some((n) => n.toLowerCase() === name.toLowerCase())) continue;
    names.push(name);
    if (names.length >= max) break;
  }
  return names;
}

export function replaceSequenceTokens(template: string, ctx: SequenceExecutionContext): string {
  const username = ctx.username || 'viewer';
  const mention = `@${username}`;
  const input = ctx.userInput || '';
  const raider = ctx.raider || ctx.username || 'raider';
  const viewers = ctx.viewers != null ? String(ctx.viewers) : '0';
  const streak = ctx.streak != null ? String(ctx.streak) : '1';
  let target = extractTargetUsername(input);
  if (!target && ctx.source === 'raid') {
    target = extractTargetUsername(raider);
  }

  const streamer = ctx.broadcasterName || 'streamer';

  return template
    .replace(/\{username\}/gi, username)
    .replace(/\{user\}/gi, username)
    .replace(/\{mention\}/gi, mention)
    .replace(/\{input\}/gi, input)
    .replace(/\{target\}/gi, target)
    .replace(/\{target_user\}/gi, target)
    .replace(/\{raider\}/gi, raider)
    .replace(/\{viewers\}/gi, viewers)
    .replace(/\{streak\}/gi, streak)
    .replace(/\{clip_url\}/gi, ctx.clipUrl ?? '')
    .replace(/\{clip_count\}/gi, String(ctx.clipCount ?? 0))
    .replace(/\{streamer\}/gi, streamer)
    .replace(/\{broadcaster\}/gi, streamer);
}

export function calculateWaitMs(duration?: number, unit?: 'seconds' | 'minutes'): number {
  const amount = duration != null && !Number.isNaN(duration) && duration > 0 ? duration : 0;
  if (unit === 'minutes') {
    return Math.round(amount * 60 * 1000);
  }
  return Math.round(amount * 1000);
}

export function isSequenceOnCooldown(sequence: CommandSequence, lastRanAtUtcMs?: number, nowUtcMs: number = Date.now()): boolean {
  if (!sequence.cooldownSeconds || sequence.cooldownSeconds <= 0 || !lastRanAtUtcMs) {
    return false;
  }
  return nowUtcMs - lastRanAtUtcMs < sequence.cooldownSeconds * 1000;
}

/** The roles of the chatter who typed a chat command. */
export interface ChatSenderRoles {
  isBroadcaster?: boolean;
  isMod?: boolean;
  isVip?: boolean;
  isSubscriber?: boolean;
}

export type ChatPermission = NonNullable<ActionTrigger['chatPermission']>;

/**
 * Whether a chatter may use a chat trigger. Each level includes the ones above it: subscriber = subs, VIPs, mods and
 * the streamer; vip = VIPs, mods and the streamer; moderator = mods and the streamer. Missing = everyone.
 */
export function chatPermissionAllows(permission: ChatPermission | undefined, sender: ChatSenderRoles): boolean {
  const level = permission ?? 'everyone';
  if (level === 'everyone') return true;
  if (sender.isBroadcaster) return true;
  if (level === 'broadcaster') return false;
  if (sender.isMod) return true;
  if (level === 'moderator') return false;
  if (sender.isVip) return true;
  if (level === 'vip') return false;
  return Boolean(sender.isSubscriber);
}

export interface SequenceTriggerQuery {
  customRewardId?: string;
  rewardTitle?: string;
  chatMessage?: string;
  /**
   * Who typed `chatMessage`. Set for real chat, where a chat trigger's "who can use it" is checked. Missing for
   * the app's own calls (Run Command, a channel points reward's text), which are never refused.
   */
  sender?: ChatSenderRoles;
  raid?: {
    fromUserName: string;
    fromUserLogin: string;
    viewers: number;
  };
  follow?: {
    userId: string;
    userName: string;
    userLogin: string;
  };
  watchStreak?: {
    userId: string;
    userName: string;
    userLogin: string;
    streak: number;
    message?: string;
  };
}

export function matchesSequenceTrigger(sequence: CommandSequence, query: SequenceTriggerQuery): boolean {
  if (!sequence.enabled) return false;

  // If triggers array is defined (including empty array), evaluate triggers
  if (Array.isArray(sequence.triggers)) {
    for (const trigger of sequence.triggers) {
      if (!trigger.enabled) continue;

      if (trigger.type === 'twitch_follow' && query.follow) {
        return true;
      }

      if (trigger.type === 'twitch_watch_streak' && query.watchStreak) {
        const min = trigger.minStreak ?? 1;
        if (query.watchStreak.streak >= min) {
          return true;
        }
      }

      if (trigger.type === 'twitch_raid' && query.raid) {
        const min = trigger.minViewers ?? 1;
        if (query.raid.viewers >= min) {
          return true;
        }
      }

      if (trigger.type === 'twitch_channel_points') {
        if (query.customRewardId && trigger.rewardId) {
          if (query.customRewardId.trim().toLowerCase() === trigger.rewardId.trim().toLowerCase()) {
            return true;
          }
        }
        if (query.rewardTitle && trigger.rewardTitle) {
          if (query.rewardTitle.trim().toLowerCase() === trigger.rewardTitle.trim().toLowerCase()) {
            return true;
          }
        }
      }

      if (
        trigger.type === 'twitch_chat' &&
        query.chatMessage &&
        chatMessageMatchesTrigger(trigger, query.chatMessage) &&
        (!query.sender || chatPermissionAllows(trigger.chatPermission, query.sender))
      ) {
        return true;
      }
    }
    return false;
  }

  // Fallback for legacy sequences:
  // Channel points matching
  if (sequence.triggerType === 'channel_points' || sequence.triggerType === 'both') {
    if (query.customRewardId && sequence.rewardId) {
      if (query.customRewardId.trim().toLowerCase() === sequence.rewardId.trim().toLowerCase()) {
        return true;
      }
    }
    if (query.rewardTitle && sequence.rewardTitle) {
      if (query.rewardTitle.trim().toLowerCase() === sequence.rewardTitle.trim().toLowerCase()) {
        return true;
      }
    }
  }

  // Chat command matching
  if (sequence.triggerType === 'chat' || sequence.triggerType === 'both') {
    if (query.chatMessage && sequence.chatTrigger) {
      const trigger = sequence.chatTrigger.trim().toLowerCase();
      const rawMsg = query.chatMessage.trim().toLowerCase();
      if (rawMsg === trigger || rawMsg.startsWith(`${trigger} `)) {
        return true;
      }
    }
  }

  return false;
}

/** The longest an If step waits for a mini game / poll to finish before it gives up and is skipped. */
export const IF_WAIT_CAP_MS = 15 * 60 * 1000;

export type IfResult =
  | { kind: 'duel'; outcome: DuelOutcome }
  | { kind: 'poll'; outcome: PollOutcome };

/**
 * true / false = which branch to run; null = no usable result (skip the If step).
 * A condition that doesn't match the kind of game that ran is also "no usable result".
 */
export function evaluateIfCondition(
  condition: SequenceIfCondition,
  option: string | undefined,
  result: IfResult | null,
): boolean | null {
  if (!result) return null;
  if (result.kind === 'duel') {
    const { outcome } = result;
    switch (condition) {
      case 'duel_challenger_won':
        return outcome.kind === 'win' && outcome.challengerWon;
      case 'duel_opponent_won':
        return outcome.kind === 'win' && !outcome.challengerWon;
      case 'duel_no_winner':
        return outcome.kind === 'no_winner';
      default:
        return null;
    }
  }
  const { outcome } = result;
  switch (condition) {
    case 'poll_winner_is':
      return (
        outcome.kind === 'winner' &&
        outcome.label.trim().toLowerCase() === (option ?? '').trim().toLowerCase()
      );
    case 'poll_tie':
      return outcome.kind === 'tie';
    case 'poll_no_votes':
      return outcome.kind === 'none';
    default:
      return null;
  }
}

async function withCap<T>(promise: Promise<T>, capMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), capMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type LastGame =
  | { kind: 'duel'; outcome: Promise<DuelOutcome | null> | null }
  | { kind: 'poll'; waitForEnd: boolean };

/** Why `targetId` cannot be called from `caller` right now, or null if it can. */
export function sequenceCallBlockReason(targetId: string, caller: string, ctx: SequenceExecutionContext): string | null {
  const stack = [...(ctx.callStack ?? []), caller];
  if (stack.includes(targetId)) return 'it would call itself in a loop';
  if (stack.length >= MAX_SEQUENCE_CALL_DEPTH) return `sequences are nested more than ${MAX_SEQUENCE_CALL_DEPTH} levels deep`;
  return null;
}

const defaultDelay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function executeSequence(
  sequence: CommandSequence,
  ctx: SequenceExecutionContext,
  sinks: SequenceExecutionSinks = {},
): Promise<SequenceExecutionResult> {
  const delay = sinks.delay ?? defaultDelay;
  const log = sinks.log ?? (() => {});

  log('trigger', `Starting Sequence [${sequence.name}] triggered by ${ctx.username} (${ctx.source})`);

  let executedCount = 0;
  let lastGame: LastGame | null = null;

  const runSteps = async (steps: SequenceStep[], topLevel: boolean): Promise<SequenceExecutionResult | null> => {
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (topLevel) sinks.onStepStart?.(i, step);

    try {
      switch (step.type) {
        case 'comment': {
          log('system', `[Sequence ${sequence.name}] Step ${i + 1}: // ${step.commentText || ''}`);
          break;
        }

        case 'chat': {
          if (step.chatRandom) {
            const file = step.chatLinesFile?.trim();
            const lines = file ? (sinks.readTextLines ? await sinks.readTextLines(file) : []) : linesFromText(step.chatMessage);
            const line = chatLineDeck.next(step.id, lines);
            if (!line) {
              log('obs-error', `[Sequence ${sequence.name}] Step ${i + 1}: No line to send${file ? ` (file "${file}" is missing or empty)` : ' (the list is empty)'}`);
              break;
            }
            const formatted = replaceSequenceTokens(line, ctx);
            log('chat', `[Sequence ${sequence.name}] Step ${i + 1}: Send random line "${formatted}"`);
            if (sinks.sendChatMessage) await sinks.sendChatMessage(formatted);
            break;
          }
          if (step.chatMessage?.trim()) {
            const formatted = replaceSequenceTokens(step.chatMessage, ctx);
            log('chat', `[Sequence ${sequence.name}] Step ${i + 1}: Send chat "${formatted}"`);
            if (sinks.sendChatMessage) {
              await sinks.sendChatMessage(formatted);
            }
          }
          break;
        }

        case 'counter': {
          if (step.counterId && step.counterAction) {
            log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: Counter ${step.counterId} -> ${step.counterAction}`);
            if (sinks.executeCounterAction) {
              await sinks.executeCounterAction(step.counterId, step.counterAction);
            }
          }
          break;
        }

        case 'command': {
          if (step.commandTrigger?.trim()) {
            log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: Run command "${step.commandTrigger.trim()}"`);
            if (sinks.executeCommand) {
              await sinks.executeCommand(step.commandTrigger.trim(), { ...ctx, callStack: [...(ctx.callStack ?? []), sequence.id] });
            }
          }
          break;
        }

        case 'run_sequence': {
          if (!step.sequenceId) {
            log('system', `[Sequence ${sequence.name}] Step ${i + 1}: Run Sequence skipped, no sequence selected.`);
            break;
          }
          const blocked = sequenceCallBlockReason(step.sequenceId, sequence.id, ctx);
          if (blocked) {
            log('obs-error', `[Sequence ${sequence.name}] Step ${i + 1}: Run Sequence skipped, ${blocked}.`);
            break;
          }
          if (!sinks.runSequence) break;
          const childCtx = { ...ctx, callStack: [...(ctx.callStack ?? []), sequence.id] };
          const wait = step.waitForSequence !== false;
          log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: Run another sequence${wait ? '' : ' (not waiting)'}`);
          const running = sinks.runSequence(step.sequenceId, childCtx);
          if (!wait) {
            void running.catch((err) => log('obs-error', `[Sequence ${sequence.name}] Called sequence failed: ${String(err)}`));
            break;
          }
          const childResult = await running;
          if (!childResult) {
            log('obs-error', `[Sequence ${sequence.name}] Step ${i + 1}: the sequence to run no longer exists.`);
          } else if (!childResult.ok) {
            log('obs-error', `[Sequence ${sequence.name}] Step ${i + 1}: the called sequence stopped early${childResult.error ? `: ${childResult.error}` : ''}.`);
          }
          break;
        }

        case 'wait': {
          const waitMs = calculateWaitMs(step.waitDuration, step.waitUnit);
          if (waitMs > 0) {
            log('system', `[Sequence ${sequence.name}] Step ${i + 1}: Waiting ${step.waitDuration} ${step.waitUnit || 'seconds'}...`);
            await delay(waitMs);
          }
          break;
        }

        case 'moderation': {
          const action = step.moderationAction || 'smart_timeout';
          const rawTarget = step.targetUser !== undefined ? step.targetUser.trim() : '{input}';
          const resolvedTarget = replaceSequenceTokens(rawTarget, ctx).trim();
          const maxTargets = Math.min(MAX_MODERATION_TARGETS, Math.max(1, Math.floor(step.moderationMaxTargets ?? 1)));
          const multi = maxTargets > 1 && (action === 'smart_timeout' || action === 'timeout');
          const targets = multi ? extractTargetUsernames(resolvedTarget, maxTargets) : [extractTargetUsername(resolvedTarget)];
          const firstTarget = targets[0] ?? '';

          if (action !== 'clear_chat' && !firstTarget) {
            const errMsg = `Moderation action "${action}" skipped — empty target username. (Usage: ${sequence.chatTrigger || sequence.name} @username)`;
            log('obs-error', `[Sequence ${sequence.name}] Step ${i + 1}: ${errMsg}`);
            if (topLevel) sinks.onStepComplete?.(i, step);
            return { ok: false, executedSteps: executedCount, error: errMsg };
          }

          if (action === 'steal_vip') {
            const thief = extractTargetUsername(ctx.userLogin || ctx.username);
            const outcome = await runStealVip(step, thief, firstTarget, ctx, sinks, (kind, msg) => log(kind, `[Sequence ${sequence.name}] Step ${i + 1}: ${msg}`));
            if (!outcome.ok) {
              if (topLevel) sinks.onStepComplete?.(i, step);
              return { ok: false, executedSteps: executedCount, error: outcome.error };
            }
            break;
          }

          const duration = step.durationSeconds && step.durationSeconds > 0 ? step.durationSeconds : 60;
          const reason = step.reason ? replaceSequenceTokens(step.reason, ctx) : `Triggered by ${ctx.username} via Streamer Hub`;

          if (multi) log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: Moderation "${action}" on ${targets.length} viewer(s): ${targets.join(', ')}`);

          let failure: string | null = null;
          for (const cleanTarget of targets) {
            log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: Moderation "${action}" on "${cleanTarget}" (duration: ${duration}s)`);

            if (
              (action === 'smart_timeout' || action === 'timeout' || action === 'ban') &&
              sinks.isModerationProtected?.(step, cleanTarget)
            ) {
              log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: Skipped "${action}", @${cleanTarget} is protected.`);
              const template = protectedUserMessage(cleanTarget, step.modProtectedUserMessages) ?? step.modProtectedMessage?.trim();
              if (template && sinks.sendChatMessage) {
                await sinks.sendChatMessage(replaceSequenceTokens(template.replace(/\{protected\}/gi, cleanTarget), ctx));
              }
              continue;
            }

            if (sinks.executeModerationAction) {
              const res = await sinks.executeModerationAction(action, cleanTarget, duration, reason);
              if (!res.ok) {
                const rawErr = res.error || 'UNKNOWN';
                let userFriendlyMsg = rawErr;
                if (rawErr === 'CANNOT_TIMEOUT_BROADCASTER' || rawErr === 'CANNOT_BAN_BROADCASTER') {
                  userFriendlyMsg = 'Cannot timeout or ban the channel broadcaster (Twitch does not allow self-moderation of the channel owner).';
                } else if (rawErr.includes('403') || rawErr.includes('Forbidden') || rawErr.includes('401') || rawErr.includes('Unauthorized')) {
                  userFriendlyMsg = `Twitch permission denied (${rawErr}). Ensure you have moderator privileges and re-authenticate Twitch if scopes were updated.`;
                }
                log('obs-error', `[Sequence ${sequence.name}] Step ${i + 1} moderation failed${multi ? ` for ${cleanTarget}` : ''}: ${userFriendlyMsg}`);
                // With several viewers, one failure (a typo, the streamer's own name) does not spare the others
                if (!multi) {
                  failure = userFriendlyMsg;
                  break;
                }
              } else if (action === 'vip' && (step.vipStreams ?? 0) > 0) {
                sinks.onTimedVipGranted?.(cleanTarget, Math.floor(step.vipStreams ?? 0));
                log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: VIP for ${cleanTarget} lasts ${Math.floor(step.vipStreams ?? 0)} stream(s).`);
              } else if (action === 'unvip') {
                sinks.onVipRemoved?.(cleanTarget);
              } else if (res.wasMod) {
                log('system', `[Sequence ${sequence.name}] Step ${i + 1}: Note: ${cleanTarget} is a mod — temporarily unmodded, timed out for ${duration}s, and will be re-modded automatically.`);
              }
            }
          }
          if (failure) {
            if (topLevel) sinks.onStepComplete?.(i, step);
            return { ok: false, executedSteps: executedCount, error: failure };
          }
          break;
        }

        case 'sound': {
          if (step.soundPath?.trim()) {
            const vol = step.soundVolume ?? 1.0;
            log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: Play sound "${step.soundPath.trim()}" (vol: ${Math.round(vol * 100)}%)`);
            if (sinks.playSound) {
              await sinks.playSound(step.soundPath.trim(), vol);
            }
          }
          break;
        }

        case 'tts': {
          if (step.ttsText?.trim()) {
            const resolvedText = replaceSequenceTokens(step.ttsText, ctx);
            log('chat', `[Sequence ${sequence.name}] Step ${i + 1}: TTS speak "${resolvedText}"`);
            if (sinks.speakTts) {
              await sinks.speakTts(
                resolvedText,
                step.ttsVoice,
                step.ttsRate ?? 1.0,
                step.ttsPitch ?? 1.0,
                step.ttsVolume ?? 1.0,
              );
            }
          }
          break;
        }

        case 'obs_text': {
          if (step.filePath?.trim()) {
            const content = step.fileContent !== undefined ? step.fileContent : '';
            const resolvedContent = replaceSequenceTokens(content, ctx);
            log('system', `[Sequence ${sequence.name}] Step ${i + 1}: Write OBS text file "${step.filePath.trim()}" -> "${resolvedContent}"`);
            if (sinks.writeObsText) {
              await sinks.writeObsText(step.filePath.trim(), resolvedContent);
            }
          }
          break;
        }

        case 'obs_image': {
          if (step.imagePath?.trim() || step.obsImageDestinationPath?.trim()) {
            const rawPath = step.imagePath || '';
            const resolvedPath = replaceSequenceTokens(rawPath, ctx);
            const duration = step.imageDurationSeconds ?? 5;
            const pos = step.imagePosition || 'center';
            log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: Show OBS Image "${resolvedPath}" (${duration}s, ${pos})`);
            if (sinks.showObsImage) {
              const dest = step.obsImageDestinationPath
                ? replaceSequenceTokens(step.obsImageDestinationPath, ctx)
                : undefined;
              await sinks.showObsImage(
                {
                  ...step,
                  imagePath: resolvedPath,
                  imageUrl: resolvedPath,
                  durationSeconds: duration,
                  position: pos,
                  animation: step.imageAnimation || 'bounce',
                  scale: step.imageScale,
                  destinationPath: dest,
                  obsImageDestinationPath: dest,
                },
                ctx,
              );
            }
          }
          break;
        }

        case 'clip_create': {
          log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: Create a clip for ${ctx.username}`);
          if (!sinks.createClip) break;
          const made = await sinks.createClip(
            { ...step, clipTitle: replaceSequenceTokens(step.clipTitle ?? DEFAULT_CLIP_TITLE, ctx).trim() },
            ctx,
          );
          if (!made.ok) {
            const why = made.error === 'MISSING_SCOPE'
              ? 'Twitch has not allowed clipping yet. Reconnect Twitch once in Settings.'
              : made.error === 'CHANNEL_OFFLINE'
                ? 'the channel is offline'
                : made.error ?? 'unknown';
            log('obs-error', `[Sequence ${sequence.name}] Step ${i + 1}: Clip not created (${why})`);
            const failMessage = replaceSequenceTokens(step.clipCreateFailMessage ?? DEFAULT_CLIP_FAIL_MESSAGE, ctx);
            if (failMessage.trim() && sinks.sendChatMessage) await sinks.sendChatMessage(failMessage);
            return { ok: false, executedSteps: executedCount, error: `Clip not created: ${why}` };
          }
          ctx = { ...ctx, clipUrl: made.url ?? '', clipCount: made.count ?? 1 };
          // Tell chat. A step made before this option existed has no message of its own: it announces by default,
          // except when a chat step after it already posts the link (that would say it twice).
          const announce = step.clipAnnounceMessage ?? (laterStepPostsClip(steps, i) ? '' : DEFAULT_CLIP_ANNOUNCE_MESSAGE);
          const announcement = replaceSequenceTokens(announce, ctx).trim();
          if (announcement && sinks.sendChatMessage) await sinks.sendChatMessage(announcement);
          break;
        }

        case 'obs_clip': {
          const channel = extractTargetUsername(replaceSequenceTokens(step.clipChannel ?? '{target}', ctx));
          if (!channel) {
            log('system', `[Sequence ${sequence.name}] Step ${i + 1}: Show clip skipped, no channel to take it from (channel field "${step.clipChannel ?? '{target}'}", source ${ctx.source}, input "${ctx.userInput ?? ''}", raider "${ctx.raider ?? ''}")`);
            break;
          }
          log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: Show clip from "${channel}"`);
          if (sinks.showObsClip) {
            const res = await sinks.showObsClip(
              {
                ...step,
                clipChannel: channel,
                clipCaption: step.clipCaption ? replaceSequenceTokens(step.clipCaption, ctx) : step.clipCaption,
              },
              ctx,
            );
            if (!res.ok) {
              log('system', `[Sequence ${sequence.name}] Step ${i + 1}: No clip shown for "${channel}" (${res.error ?? 'unknown'}); continuing`);
            } else if (step.clipWaitForEnd && res.durationSeconds) {
              const ms = Math.round(res.durationSeconds * 1000);
              await (sinks.waitForClipEnd ? sinks.waitForClipEnd(ms) : delay(ms));
            }
          }
          break;
        }

        case 'video_request': {
          const settings = videoRequestSettings(step);
          const lang = sinks.language ?? 'en';
          const who = ctx.username || 'viewer';
          const said = replaceSequenceTokens(settings.input, ctx).trim();
          const post = async (template: string, title: string, position?: number) => {
            const text = replaceSequenceTokens(fillVideoMessage(template, { username: who, title, position }), ctx).trim();
            if (text && sinks.sendChatMessage) await sinks.sendChatMessage(text);
          };
          const link = parseYouTubeLink(said);
          if (!link) {
            log('system', `[Sequence ${sequence.name}] Step ${i + 1}: Video request from ${who} refused, no YouTube link in "${said}"`);
            await post(videoMessageTemplate(step, 'invalid', lang), '');
            break;
          }
          if (!sinks.requestVideo) break;
          const res = await sinks.requestVideo(step, ctx, link);
          if (!res.ok) {
            log('obs-error', `[Sequence ${sequence.name}] Step ${i + 1}: Video request from ${who} not taken (${res.error ?? 'unknown'})`);
            break;
          }
          const title = res.title || link.videoId;
          const waiting = res.status === 'waiting';
          log(
            'trigger',
            `[Sequence ${sequence.name}] Step ${i + 1}: Video request from ${who}: "${title}" ${waiting ? `waits for approval (#${res.position ?? 1})` : `is #${res.position ?? 1} in line`}`,
          );
          await post(videoMessageTemplate(step, waiting ? 'waiting' : 'queued', lang), title, res.position);
          break;
        }

        case 'clip_request': {
          const who = ctx.username || 'viewer';
          const said = replaceSequenceTokens(step.clipRequest?.input?.trim() || '{input}', ctx).trim();
          if (!sinks.requestClip) break;
          const res = await sinks.requestClip(step, ctx, said);
          log(
            res.kind === 'queued' ? 'trigger' : 'system',
            `[Sequence ${sequence.name}] Step ${i + 1}: Clip request from ${who}: ${res.kind === 'queued' ? `"${res.title ?? ''}" is #${res.position ?? 1} in line` : `refused (${res.kind})`}`,
          );
          const text = replaceSequenceTokens(res.message, ctx).trim();
          if (text && sinks.sendChatMessage) await sinks.sendChatMessage(text);
          break;
        }

        case 'duel': {
          const mode = step.duelMode || 'random';
          const rawOpponent = step.duelOpponent !== undefined ? step.duelOpponent : '{input}';
          const resolvedOpponent = replaceSequenceTokens(rawOpponent, ctx).trim();
          const cleanOpponent = extractTargetUsername(resolvedOpponent) || resolvedOpponent.replace(/^@+/, '');
          log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: Timeout Duel (${mode}) against "${cleanOpponent}"`);
          lastGame = { kind: 'duel', outcome: null };
          if (sinks.executeDuel) {
            const res = await sinks.executeDuel(
              {
                ...step,
                duelOpponent: cleanOpponent,
              },
              ctx,
            );
            lastGame = { kind: 'duel', outcome: typeof res === 'object' && res ? res.outcome ?? null : null };
          }
          break;
        }

        case 'duel_streamer': {
          const mode = step.duelMode || 'random';
          const streamerTarget = ctx.broadcasterName?.trim() || 'streamer';
          const rawOpponent = step.duelOpponent ? replaceSequenceTokens(step.duelOpponent, ctx).trim() : streamerTarget;
          const cleanOpponent = extractTargetUsername(rawOpponent) || rawOpponent.replace(/^@+/, '') || streamerTarget;
          log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: Challenge Streamer (${mode}) against "${cleanOpponent}"`);
          lastGame = { kind: 'duel', outcome: null };
          if (sinks.executeDuel) {
            const res = await sinks.executeDuel(
              {
                ...step,
                type: 'duel_streamer',
                duelOpponent: cleanOpponent,
              },
              ctx,
            );
            lastGame = { kind: 'duel', outcome: typeof res === 'object' && res ? res.outcome ?? null : null };
          }
          break;
        }

        case 'poll': {
          const action = step.pollAction || 'start';
          log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: Live Poll -> ${action}`);
          if (sinks.executePollAction) {
            await sinks.executePollAction(
              action,
              step.pollQuestion ? replaceSequenceTokens(step.pollQuestion, ctx) : undefined,
              step.pollOptions,
              step.pollDurationSeconds,
            );
          }
          // 'start' leaves the poll running (If waits for it to close); 'end' has a final result already
          lastGame = action === 'reset' ? null : { kind: 'poll', waitForEnd: action === 'start' };
          break;
        }

        case 'if': {
          const condition = step.ifCondition;
          if (!condition) {
            log('system', `[Sequence ${sequence.name}] Step ${i + 1}: If skipped — no condition selected.`);
            break;
          }
          if (!lastGame) {
            log('system', `[Sequence ${sequence.name}] Step ${i + 1}: If skipped — no mini game or poll ran before it.`);
            break;
          }

          log('system', `[Sequence ${sequence.name}] Step ${i + 1}: If — waiting for the ${lastGame.kind === 'duel' ? 'mini game' : 'poll'} result...`);
          let result: IfResult | null = null;
          if (lastGame.kind === 'duel') {
            const outcome = lastGame.outcome ? await withCap(lastGame.outcome, IF_WAIT_CAP_MS) : null;
            if (outcome) result = { kind: 'duel', outcome };
          } else if (sinks.getPollOutcome) {
            const outcome = await withCap(sinks.getPollOutcome(lastGame.waitForEnd), IF_WAIT_CAP_MS);
            if (outcome) result = { kind: 'poll', outcome };
          }

          const verdict = evaluateIfCondition(condition, step.ifOption, result);
          if (verdict === null) {
            log('system', `[Sequence ${sequence.name}] Step ${i + 1}: If skipped — no usable result (game did not finish, was cancelled, or does not match this condition).`);
            break;
          }

          const branch = (verdict ? step.ifThen : step.ifElse) ?? [];
          log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: If is ${verdict ? 'TRUE' : 'FALSE'} — running ${branch.length} ${verdict ? 'Then' : 'Else'} step(s).`);
          const branchFailure = await runSteps(branch, false);
          if (branchFailure) return branchFailure;
          break;
        }

        case 'mic_mute': {
          const duration = step.micMuteDurationSeconds && step.micMuteDurationSeconds > 0 ? step.micMuteDurationSeconds : 5;
          const sourceName = step.micMuteSourceName?.trim();
          const targetDesc = sourceName ? `source [${sourceName}]` : 'streamer microphone';
          log('trigger', `[Sequence ${sequence.name}] Step ${i + 1}: Mute ${targetDesc} for ${duration}s`);
          if (sinks.muteMic) {
            await sinks.muteMic(duration, sourceName || undefined);
          }
          break;
        }
      }

      executedCount++;
      if (topLevel) sinks.onStepComplete?.(i, step);
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      log('obs-error', `[Sequence ${sequence.name}] Step ${i + 1} failed: ${errorMsg}`);
      if (topLevel) sinks.onStepComplete?.(i, step);
      return { ok: false, executedSteps: executedCount, error: errorMsg };
    }
  }
  return null;
  };

  const failure = await runSteps(sequence.steps, true);
  if (failure) return failure;

  log('trigger', `Sequence [${sequence.name}] completed (${executedCount} steps).`);
  return { ok: true, executedSteps: executedCount };
}

export const DEFAULT_STEAL_VIP_MESSAGE = {
  en: '@{username} stole the VIP from @{target}!',
  ar: '@{username} سرق الـ VIP من @{target}!',
};
export const DEFAULT_STEAL_VIP_NOT_VIP_MESSAGE = {
  en: '@{username}, @{target} is not a VIP, so there is nothing to steal.',
  ar: '@{username}، @{target} ليس VIP، فلا يوجد ما يُسرق.',
};
const STEAL_VIP_ALREADY = {
  en: '@{username}, you are already a VIP.',
  ar: '@{username}، أنت VIP بالفعل.',
};
const STEAL_VIP_SELF = {
  en: '@{username}, you cannot steal your own VIP.',
  ar: '@{username}، لا يمكنك سرقة الـ VIP من نفسك.',
};

/**
 * Steal VIP: the viewer who redeemed (the thief) takes the VIP badge from the viewer they named. A shield never stops
 * it. A moderator who steals gives up the mod role (Twitch does not allow both). With `vipStreams`, the thief's VIP
 * lasts that many streams; the target's stream limit, if any, goes with their VIP.
 */
async function runStealVip(
  step: SequenceStep,
  thief: string,
  target: string,
  ctx: SequenceExecutionContext,
  sinks: SequenceExecutionSinks,
  log: (kind: LogKind, message: string) => void,
): Promise<{ ok: boolean; error?: string }> {
  const lang = sinks.language ?? 'en';
  const say = async (template: string | undefined) => {
    const text = replaceSequenceTokens((template ?? '').replace(/\{target\}/gi, target), ctx);
    if (text.trim() && sinks.sendChatMessage) await sinks.sendChatMessage(text);
  };
  if (!thief) {
    log('obs-error', 'Steal VIP skipped, nobody to give the VIP to (run it from a chat command or a channel points reward).');
    return { ok: false, error: 'NO_THIEF' };
  }
  if (!sinks.stealVip) return { ok: true };

  log('trigger', `Steal VIP: ${thief} takes the VIP of ${target}`);
  const res = await sinks.stealVip(thief, target);
  if (res.ok) {
    sinks.onVipRemoved?.(target);
    const streams = Math.floor(step.vipStreams ?? 0);
    if (streams > 0) sinks.onTimedVipGranted?.(thief, streams);
    else sinks.onVipRemoved?.(thief);
    if (res.thiefLostMod) log('system', `Steal VIP: ${thief} was a moderator and gave up the mod role for the VIP.`);
    await say(step.stealVipMessage ?? DEFAULT_STEAL_VIP_MESSAGE[lang]);
    return { ok: true };
  }

  const error = res.error ?? 'UNKNOWN';
  if (error === 'TARGET_NOT_VIP') await say(step.stealVipNotVipMessage ?? DEFAULT_STEAL_VIP_NOT_VIP_MESSAGE[lang]);
  else if (error === 'ALREADY_VIP') await say(STEAL_VIP_ALREADY[lang]);
  else if (error === 'SAME_USER') await say(STEAL_VIP_SELF[lang]);
  log('obs-error', `Steal VIP failed: ${error}`);
  return { ok: false, error: `Steal VIP: ${error}` };
}
