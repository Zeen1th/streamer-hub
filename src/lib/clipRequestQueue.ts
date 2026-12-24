import type { ClipRequestConfig, CommandSequence, OverlayAnimation, OverlayPosition, SequenceStep } from '../rpc/contracts';
import { DEFAULT_CLIP_SKIP_WHO, type ClipSkipWho } from './clipSkip.ts';
import { cleanHexColor, CLIP_CAPTION_BACKGROUNDS, CLIP_CAPTION_PLACEMENTS, type ClipCaptionBackground, type ClipCaptionPlacement } from './clipCaption.ts';

/*
 * Viewer Twitch clip requests. Separate from the YouTube video requests on purpose: its own command type, queue,
 * browser source and rules. Pure, so the rules (limits, cooldowns, channel filters) and the queue can be tested:
 * - a request is checked in two rounds: before the Twitch lookup (cooldown, room in the queue) and after it (channel,
 *   length, already queued),
 * - accepted clips wait in "queue" in the order viewers asked; one plays at a time,
 * - "paused" holds the queue: the clip on screen goes back to the front and nothing starts until it is resumed.
 */

export type ClipRequestMessageKind =
  | 'queued'
  | 'playing'
  | 'invalid'
  | 'notFound'
  | 'lookupFailed'
  | 'tooLong'
  | 'channelNotAllowed'
  | 'queueFull'
  | 'userLimit'
  | 'notAllowed'
  | 'cooldown'
  | 'duplicate';

/** Every kind, in the order the editor lists them. */
export const CLIP_REQUEST_MESSAGE_KINDS: readonly ClipRequestMessageKind[] = [
  'queued',
  'playing',
  'invalid',
  'notFound',
  'lookupFailed',
  'tooLong',
  'channelNotAllowed',
  'queueFull',
  'userLimit',
  'notAllowed',
  'cooldown',
  'duplicate',
];

/** A refusal, as one of the chat messages. */
export type ClipRequestRejection = Exclude<ClipRequestMessageKind, 'queued' | 'playing'>;

export type ClipRequestChannels = 'any' | 'own';

export type ClipRequestRole = 'subscriber' | 'vip' | 'moderator';
export const CLIP_REQUEST_ROLES: readonly ClipRequestRole[] = ['subscriber', 'vip', 'moderator'];

export const DEFAULT_CLIP_REQUEST_COMMAND = '!clipreq';
export const DEFAULT_CLIP_REQUEST_INPUT = '{input}';
export const DEFAULT_CLIP_REQUEST_MAX_QUEUE = 20;
export const MAX_CLIP_REQUEST_MAX_QUEUE = 100;
export const DEFAULT_CLIP_REQUEST_MAX_PER_USER = 2;
export const MAX_CLIP_REQUEST_MAX_PER_USER = 20;
/** Twitch clips are at most 60 seconds, so 60 lets every clip in. */
export const MAX_CLIP_REQUEST_SECONDS = 60;
export const MIN_CLIP_REQUEST_SECONDS = 5;
export const DEFAULT_CLIP_REQUEST_SECONDS = 60;
export const DEFAULT_CLIP_REQUEST_USER_COOLDOWN = 60;
export const DEFAULT_CLIP_REQUEST_GLOBAL_COOLDOWN = 0;
export const MAX_CLIP_REQUEST_COOLDOWN = 3600;
export const DEFAULT_CLIP_REQUEST_VOLUME = 0.8;
export const DEFAULT_CLIP_REQUEST_SIZE = 55;
export const DEFAULT_CLIP_REQUEST_POSITION: OverlayPosition = 'center';
export const DEFAULT_CLIP_REQUEST_ANIMATION: OverlayAnimation = 'zoom';
export const DEFAULT_CLIP_REQUEST_SKIP_COMMAND = '!skipclip';
/** Extra time a clip may run past its length before the app stops waiting for the overlay and moves on. */
export const CLIP_REQUEST_SAFETY_MARGIN_MS = 15_000;
/** Gap between two clips, so the leaving animation of one does not cut into the next. */
export const CLIP_REQUEST_GAP_MS = 600;

/** Chat messages. Tokens: {username} {title} {position} {channel} {seconds} {max} {roles}. Empty = post nothing. */
export const DEFAULT_CLIP_REQUEST_MESSAGES: Record<'en' | 'ar', Record<ClipRequestMessageKind, string>> = {
  en: {
    queued: '@{username} your clip "{title}" is #{position} in line.',
    playing: 'Now playing "{title}" from {channel}, requested by @{username}.',
    invalid: '@{username} that is not a Twitch clip link. Send one like https://clips.twitch.tv/...',
    notFound: '@{username} I could not find that clip. It may have been deleted.',
    lookupFailed: '@{username} I could not check that clip right now. Try again in a moment.',
    tooLong: '@{username} that clip is too long. Clips up to {max}s please.',
    channelNotAllowed: '@{username} clips from {channel} are not allowed here.',
    queueFull: '@{username} the clip queue is full ({max}). Try again later.',
    userLimit: '@{username} you already have {max} clips in the queue.',
    notAllowed: '@{username} clip requests are only for: {roles}.',
    cooldown: '@{username} please wait {seconds}s before you request another clip.',
    duplicate: '@{username} that clip is already in the queue.',
  },
  ar: {
    queued: '@{username} كليبك "{title}" رقم {position} في الدور.',
    playing: 'يُعرض الآن "{title}" من قناة {channel}، بطلب من @{username}.',
    invalid: '@{username} هذا ليس رابط كليب من تويتش. أرسل رابطاً مثل https://clips.twitch.tv/...',
    notFound: '@{username} لم أجد هذا الكليب، ربما حُذف.',
    lookupFailed: '@{username} تعذّر التحقق من الكليب الآن، حاول بعد قليل.',
    tooLong: '@{username} هذا الكليب طويل، الحد الأقصى {max} ثانية.',
    channelNotAllowed: '@{username} كليبات قناة {channel} غير مسموحة هنا.',
    queueFull: '@{username} قائمة الكليبات ممتلئة ({max}). حاول لاحقاً.',
    userLimit: '@{username} لديك بالفعل {max} من الكليبات في القائمة.',
    notAllowed: '@{username} طلب الكليبات متاح فقط لـ: {roles}.',
    cooldown: '@{username} انتظر {seconds} ثانية قبل أن تطلب كليباً آخر.',
    duplicate: '@{username} هذا الكليب موجود في القائمة بالفعل.',
  },
};

/** The caption on the clip. Tokens: {title} {username} {channel} {creator}. */
export const DEFAULT_CLIP_REQUEST_CAPTION: Record<'en' | 'ar', string> = {
  en: '{title} · requested by {username}',
  ar: '{title} · بطلب من {username}',
};

export interface ClipRequestLook {
  volume: number;
  position: OverlayPosition;
  animation: OverlayAnimation;
  /** Percent of the screen width. */
  size: number;
  showCaption: boolean;
  captionPlacement: ClipCaptionPlacement;
  captionBackground: ClipCaptionBackground;
  captionColor: string;
  captionOpacity: number;
}

export interface ClipRequestSettings extends ClipRequestLook {
  input: string;
  /** null = everyone. */
  allowedRoles: ClipRequestRole[] | null;
  maxQueue: number;
  /** 0 = no limit. */
  maxPerUser: number;
  maxSeconds: number;
  channels: ClipRequestChannels;
  /** Logins (lower case, no @). */
  blockedChannels: string[];
  userCooldownSeconds: number;
  globalCooldownSeconds: number;
  caption: string;
  skipCommand: string;
  skipWho: ClipSkipWho;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(min, n));
}

/** "@Foo, bar  baz" -> ["foo", "bar", "baz"], without repeats. */
export function cleanChannelList(raw: string | readonly string[] | undefined): string[] {
  const parts = typeof raw === 'string' ? raw.split(/[\s,،;]+/) : [...(raw ?? [])];
  const out: string[] = [];
  for (const part of parts) {
    const login = String(part).trim().replace(/^@+/, '').toLowerCase();
    if (login && /^[a-z0-9_]{1,25}$/.test(login) && !out.includes(login)) out.push(login);
  }
  return out;
}

const POSITIONS: readonly OverlayPosition[] = ['center', 'top-left', 'top-right', 'bottom-left', 'bottom-right', 'top-center', 'bottom-center', 'fullscreen'];
const ANIMATIONS: readonly OverlayAnimation[] = ['bounce', 'fade', 'zoom', 'slide-up', 'slide-down', 'none'];

/** Every option with its default filled in and numbers kept in range. */
export function clipRequestSettings(config: ClipRequestConfig | undefined, lang: 'en' | 'ar' = 'en'): ClipRequestSettings {
  const c = config ?? {};
  return {
    input: c.input?.trim() || DEFAULT_CLIP_REQUEST_INPUT,
    allowedRoles: Array.isArray(c.allowedRoles) ? CLIP_REQUEST_ROLES.filter((role) => c.allowedRoles!.includes(role)) : null,
    maxQueue: clampInt(c.maxQueue, 1, MAX_CLIP_REQUEST_MAX_QUEUE, DEFAULT_CLIP_REQUEST_MAX_QUEUE),
    maxPerUser: clampInt(c.maxPerUser, 0, MAX_CLIP_REQUEST_MAX_PER_USER, DEFAULT_CLIP_REQUEST_MAX_PER_USER),
    maxSeconds: clampInt(c.maxSeconds, MIN_CLIP_REQUEST_SECONDS, MAX_CLIP_REQUEST_SECONDS, DEFAULT_CLIP_REQUEST_SECONDS),
    channels: c.channels === 'own' ? 'own' : 'any',
    blockedChannels: cleanChannelList(c.blockedChannels),
    userCooldownSeconds: clampInt(c.userCooldownSeconds, 0, MAX_CLIP_REQUEST_COOLDOWN, DEFAULT_CLIP_REQUEST_USER_COOLDOWN),
    globalCooldownSeconds: clampInt(c.globalCooldownSeconds, 0, MAX_CLIP_REQUEST_COOLDOWN, DEFAULT_CLIP_REQUEST_GLOBAL_COOLDOWN),
    volume: Math.min(1, Math.max(0, typeof c.volume === 'number' && Number.isFinite(c.volume) ? c.volume : DEFAULT_CLIP_REQUEST_VOLUME)),
    position: POSITIONS.includes(c.position as OverlayPosition) ? (c.position as OverlayPosition) : DEFAULT_CLIP_REQUEST_POSITION,
    animation: ANIMATIONS.includes(c.animation as OverlayAnimation) ? (c.animation as OverlayAnimation) : DEFAULT_CLIP_REQUEST_ANIMATION,
    size: clampInt(c.size, 10, 100, DEFAULT_CLIP_REQUEST_SIZE),
    showCaption: c.showCaption ?? true,
    caption: typeof c.caption === 'string' ? c.caption : DEFAULT_CLIP_REQUEST_CAPTION[lang],
    captionPlacement: CLIP_CAPTION_PLACEMENTS.includes(c.captionPlacement as ClipCaptionPlacement) ? (c.captionPlacement as ClipCaptionPlacement) : 'below',
    captionBackground: CLIP_CAPTION_BACKGROUNDS.includes(c.captionBackground as ClipCaptionBackground) ? (c.captionBackground as ClipCaptionBackground) : 'dark',
    captionColor: cleanHexColor(c.captionColor),
    captionOpacity: clampInt(c.captionOpacity, 0, 100, 80),
    skipCommand: c.skipCommand?.trim() || DEFAULT_CLIP_REQUEST_SKIP_COMMAND,
    skipWho: c.skipWho ?? DEFAULT_CLIP_SKIP_WHO,
  };
}

/** The command's own text for this message, or the default in the app language when it never set one. */
export function clipRequestMessageTemplate(config: ClipRequestConfig | undefined, kind: ClipRequestMessageKind, lang: 'en' | 'ar' = 'en'): string {
  const own = config?.messages?.[kind];
  return typeof own === 'string' ? own : DEFAULT_CLIP_REQUEST_MESSAGES[lang][kind];
}

export interface ClipMessageValues {
  username: string;
  title?: string;
  position?: number;
  channel?: string;
  seconds?: number;
  max?: number;
  creator?: string;
  roles?: string;
}

/** Fills {username} {title} {position} {channel} {seconds} {max} {creator} {roles}. Unknown values become empty. */
export function fillClipRequestMessage(template: string, values: ClipMessageValues): string {
  const map: Record<string, string> = {
    username: values.username,
    title: values.title ?? '',
    position: values.position != null ? String(values.position) : '',
    channel: values.channel ?? '',
    seconds: values.seconds != null ? String(values.seconds) : '',
    max: values.max != null ? String(values.max) : '',
    creator: values.creator ?? '',
    roles: values.roles ?? '',
  };
  return template.replace(/\{(username|title|position|channel|seconds|max|creator|roles)\}/gi, (_, key: string) => map[key.toLowerCase()]);
}

// ---------------------------------------------------------------------------------------------------------------
// The clip as Twitch describes it, and the request built from it
// ---------------------------------------------------------------------------------------------------------------

export interface TwitchClipDetails {
  id: string;
  title: string;
  broadcasterId?: string;
  /** Display name of the channel the clip is from. */
  broadcasterName: string;
  broadcasterLogin?: string;
  /** True when the clip is from the streamer's own channel (the host compares ids). */
  isOwnChannel: boolean;
  creatorName?: string;
  durationSeconds: number;
  thumbnailUrl?: string;
  viewCount?: number;
}

export interface ClipRequest {
  id: string;
  slug: string;
  title: string;
  channel: string;
  channelLogin?: string;
  creator?: string;
  durationSeconds: number;
  thumbnailUrl?: string;
  /** Display name of the viewer who asked. */
  requestedBy: string;
  requesterLogin: string;
  requestedAt: number;
  /** Who may skip it from chat (from the command that took it). */
  skipWho: ClipSkipWho;
  look: ClipRequestLook;
  /** Caption with its tokens filled. Empty = no caption. */
  caption: string;
  /** "Now playing" chat message, tokens not yet filled. Empty = post nothing. */
  playingMessage: string;
}

export interface PlayingClipRequest extends ClipRequest {
  startedAt: number;
}

export interface ClipQueueState {
  queue: ClipRequest[];
  playing: PlayingClipRequest | null;
  paused: boolean;
}

export const EMPTY_CLIP_QUEUE: ClipQueueState = { queue: [], playing: null, paused: false };

// ---------------------------------------------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------------------------------------------

export interface ClipRequester {
  login: string;
  isMod?: boolean;
  isVip?: boolean;
  isSubscriber?: boolean;
  isBroadcaster?: boolean;
}

/** When requests were last taken: the whole command, and per viewer (login -> time). */
export interface ClipCooldowns {
  lastAny: number | null;
  byUser: Record<string, number>;
}

export const EMPTY_CLIP_COOLDOWNS: ClipCooldowns = { lastAny: null, byUser: {} };

export type ClipRuleResult = { ok: true } | { ok: false; reason: ClipRequestRejection; seconds?: number; max?: number };

const OK: ClipRuleResult = { ok: true };

/** May this viewer request at all? The streamer always may. */
export function mayRequestClip(settings: Pick<ClipRequestSettings, 'allowedRoles'>, who: ClipRequester): boolean {
  const roles = settings.allowedRoles;
  if (roles === null || who.isBroadcaster) return true;
  return (roles.includes('moderator') && !!who.isMod) || (roles.includes('vip') && !!who.isVip) || (roles.includes('subscriber') && !!who.isSubscriber);
}

/**
 * Cooldowns, checked before Twitch is asked. Mods and the streamer are never held back. Only accepted requests start a
 * cooldown, so a mistyped link does not lock a viewer out.
 */
export function checkClipCooldown(cooldowns: ClipCooldowns, settings: ClipRequestSettings, who: ClipRequester, now: number): ClipRuleResult {
  if (who.isBroadcaster || who.isMod) return OK;
  const waits: number[] = [];
  if (settings.globalCooldownSeconds > 0 && cooldowns.lastAny != null) {
    waits.push(cooldowns.lastAny + settings.globalCooldownSeconds * 1000 - now);
  }
  const mine = cooldowns.byUser[who.login.toLowerCase()];
  if (settings.userCooldownSeconds > 0 && mine != null) {
    waits.push(mine + settings.userCooldownSeconds * 1000 - now);
  }
  const wait = Math.max(0, ...waits);
  return wait > 0 ? { ok: false, reason: 'cooldown', seconds: Math.ceil(wait / 1000) } : OK;
}

export function recordClipCooldown(cooldowns: ClipCooldowns, login: string, now: number): ClipCooldowns {
  return { lastAny: now, byUser: { ...cooldowns.byUser, [login.toLowerCase()]: now } };
}

/** How many clips this viewer has waiting or on screen. */
export function clipsBy(state: ClipQueueState, login: string): number {
  const me = login.toLowerCase();
  return state.queue.filter((r) => r.requesterLogin === me).length + (state.playing?.requesterLogin === me ? 1 : 0);
}

/** Room in the queue, checked before Twitch is asked. The streamer is never limited. */
export function checkClipRoom(state: ClipQueueState, settings: ClipRequestSettings, who: ClipRequester): ClipRuleResult {
  if (who.isBroadcaster) return OK;
  if (state.queue.length >= settings.maxQueue) return { ok: false, reason: 'queueFull', max: settings.maxQueue };
  if (settings.maxPerUser > 0 && clipsBy(state, who.login) >= settings.maxPerUser) {
    return { ok: false, reason: 'userLimit', max: settings.maxPerUser };
  }
  return OK;
}

/** True when the clip's channel is on the blocked list (by login, or by display name for older entries). */
export function isClipChannelBlocked(clip: Pick<TwitchClipDetails, 'broadcasterLogin' | 'broadcasterName'>, blocked: readonly string[]): boolean {
  if (blocked.length === 0) return false;
  const names = [clip.broadcasterLogin, clip.broadcasterName].filter(Boolean).map((n) => n!.toLowerCase());
  return blocked.some((b) => names.includes(b.toLowerCase()));
}

/** Checks the clip Twitch described: whose channel, how long, already in line. */
export function checkClipDetails(state: ClipQueueState, settings: ClipRequestSettings, clip: TwitchClipDetails): ClipRuleResult {
  if (settings.channels === 'own' && !clip.isOwnChannel) return { ok: false, reason: 'channelNotAllowed' };
  if (isClipChannelBlocked(clip, settings.blockedChannels)) return { ok: false, reason: 'channelNotAllowed' };
  // Twitch reports lengths like 30.1 for a 30 second clip; half a second of slack keeps those in
  if (settings.maxSeconds < MAX_CLIP_REQUEST_SECONDS && clip.durationSeconds > settings.maxSeconds + 0.5) {
    return { ok: false, reason: 'tooLong', max: settings.maxSeconds };
  }
  const slug = clip.id.toLowerCase();
  if (state.playing?.slug.toLowerCase() === slug || state.queue.some((r) => r.slug.toLowerCase() === slug)) {
    return { ok: false, reason: 'duplicate' };
  }
  return OK;
}

/** The look and caption a new request takes from its command. */
export function buildClipRequest(
  clip: TwitchClipDetails,
  settings: ClipRequestSettings,
  playingMessage: string,
  who: { id: string; username: string; login: string; at: number },
): ClipRequest {
  const caption = settings.showCaption
    ? fillClipRequestMessage(settings.caption, { username: who.username, title: clip.title, channel: clip.broadcasterName, creator: clip.creatorName }).trim()
    : '';
  return {
    id: who.id,
    slug: clip.id,
    title: clip.title || clip.id,
    channel: clip.broadcasterName,
    channelLogin: clip.broadcasterLogin,
    creator: clip.creatorName,
    durationSeconds: clip.durationSeconds,
    thumbnailUrl: clip.thumbnailUrl,
    requestedBy: who.username,
    requesterLogin: who.login.toLowerCase(),
    requestedAt: who.at,
    skipWho: settings.skipWho,
    look: {
      volume: settings.volume,
      position: settings.position,
      animation: settings.animation,
      size: settings.size,
      showCaption: settings.showCaption,
      captionPlacement: settings.captionPlacement,
      captionBackground: settings.captionBackground,
      captionColor: settings.captionColor,
      captionOpacity: settings.captionOpacity,
    },
    caption,
    playingMessage,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------------------------------------------

/** Place in line counting the clip on screen: 1 = plays next (or right now when nothing is playing). */
export function clipLineNumber(state: ClipQueueState, queueIndex: number): number {
  return queueIndex + 1 + (state.playing ? 1 : 0);
}

/** Adds in the order viewers asked: a request whose Twitch lookup came back late still goes before later ones. */
export function addClipRequest(state: ClipQueueState, request: ClipRequest): { state: ClipQueueState; position: number } {
  let index = state.queue.length;
  while (index > 0 && state.queue[index - 1].requestedAt > request.requestedAt) index--;
  const next = { ...state, queue: [...state.queue.slice(0, index), request, ...state.queue.slice(index)] };
  return { state: next, position: clipLineNumber(next, index) };
}

export function removeClipRequest(state: ClipQueueState, id: string): { state: ClipQueueState; request: ClipRequest | null } {
  const request = state.queue.find((r) => r.id === id) ?? null;
  if (!request) return { state, request: null };
  return { state: { ...state, queue: state.queue.filter((r) => r.id !== id) }, request };
}

/** Moves a waiting clip up (-1) or down (+1). Unchanged at the ends. */
export function moveClipRequest(state: ClipQueueState, id: string, delta: number): ClipQueueState {
  const from = state.queue.findIndex((r) => r.id === id);
  if (from < 0) return state;
  const to = Math.min(state.queue.length - 1, Math.max(0, from + Math.trunc(delta)));
  if (to === from) return state;
  const queue = [...state.queue];
  const [item] = queue.splice(from, 1);
  queue.splice(to, 0, item);
  return { ...state, queue };
}

/** Empties the waiting list. The clip on screen keeps playing. */
export function clearClipQueue(state: ClipQueueState): { state: ClipQueueState; removed: number } {
  return { state: { ...state, queue: [] }, removed: state.queue.length };
}

/** Starts the next clip when nothing plays and the queue is not paused. `started` is null when nothing changed. */
export function startNextClip(state: ClipQueueState, now: number): { state: ClipQueueState; started: PlayingClipRequest | null } {
  if (state.paused || state.playing || state.queue.length === 0) return { state, started: null };
  const [first, ...rest] = state.queue;
  const started: PlayingClipRequest = { ...first, startedAt: now };
  return { state: { ...state, queue: rest, playing: started }, started };
}

/** The overlay says this clip ended. Ignored unless it is the one playing (a late or repeated message). */
export function finishClip(state: ClipQueueState, requestId: string): { state: ClipQueueState; finished: PlayingClipRequest | null } {
  if (!state.playing || state.playing.id !== requestId) return { state, finished: null };
  return { state: { ...state, playing: null }, finished: state.playing };
}

/** Stops the clip on screen; it does not come back. */
export function skipClip(state: ClipQueueState): { state: ClipQueueState; skipped: PlayingClipRequest | null } {
  if (!state.playing) return { state, skipped: null };
  return { state: { ...state, playing: null }, skipped: state.playing };
}

function backToFront(state: ClipQueueState): ClipQueueState {
  if (!state.playing) return state;
  const { startedAt: _startedAt, ...request } = state.playing;
  void _startedAt;
  return { ...state, playing: null, queue: [request, ...state.queue] };
}

/** Holds the queue. The clip on screen stops and goes back to the front, so it plays again from the start. */
export function pauseClipQueue(state: ClipQueueState): { state: ClipQueueState; stopped: PlayingClipRequest | null } {
  if (state.paused) return { state, stopped: null };
  return { state: { ...backToFront(state), paused: true }, stopped: state.playing };
}

export function resumeClipQueue(state: ClipQueueState): ClipQueueState {
  return state.paused ? { ...state, paused: false } : state;
}

/** Seconds the overlay plays this clip: its own length (Twitch rounds down a little), or 30 when unknown. */
export function clipPlaySeconds(request: Pick<ClipRequest, 'durationSeconds'>): number {
  return request.durationSeconds > 0 ? Math.min(MAX_CLIP_REQUEST_SECONDS + 1, request.durationSeconds + 0.5) : 30;
}

/** When the app stops waiting for the overlay's "ended" message and moves on. */
export function clipSafetyDeadline(playing: PlayingClipRequest): number {
  return playing.startedAt + clipPlaySeconds(playing) * 1000 + CLIP_REQUEST_SAFETY_MARGIN_MS;
}

function isRequest(value: unknown): value is ClipRequest {
  const r = value as ClipRequest | null;
  return Boolean(r) && typeof r!.id === 'string' && typeof r!.slug === 'string' && typeof r!.requesterLogin === 'string' && typeof r!.look === 'object' && r!.look !== null;
}

/**
 * The queue as saved before the app closed. The clip that was on screen did not finish, so it goes back to the
 * front; anything malformed is dropped.
 */
export function restoreClipQueue(saved: unknown): ClipQueueState {
  const raw = (saved ?? {}) as Partial<ClipQueueState>;
  const queue = Array.isArray(raw.queue) ? raw.queue.filter(isRequest) : [];
  const playing = isRequest(raw.playing) ? (raw.playing as PlayingClipRequest) : null;
  return backToFront({ queue, playing, paused: raw.paused === true });
}

// ---------------------------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------------------------

function* walkSteps(steps: SequenceStep[]): Generator<SequenceStep> {
  for (const step of steps) {
    yield step;
    if (step.ifThen) yield* walkSteps(step.ifThen);
    if (step.ifElse) yield* walkSteps(step.ifElse);
  }
}

/** Clip request steps of the enabled commands (also inside If branches). */
export function clipRequestSteps(sequences: CommandSequence[]): SequenceStep[] {
  const found: SequenceStep[] = [];
  for (const seq of sequences) {
    if (!seq.enabled) continue;
    for (const step of walkSteps(seq.steps ?? [])) if (step.type === 'clip_request') found.push(step);
  }
  return found;
}

/** True when this command is a clip request command (its first step takes the request). */
export function isClipRequestCommand(seq: Pick<CommandSequence, 'steps'>): boolean {
  return seq.steps?.[0]?.type === 'clip_request';
}

function normalize(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The skip command this chat line is, from any enabled clip request command. Null = not a skip command. */
export function matchClipRequestSkip(sequences: CommandSequence[], message: string): ClipRequestSettings | null {
  const said = normalize(message);
  if (!said) return null;
  for (const step of clipRequestSteps(sequences)) {
    const settings = clipRequestSettings(step.clipRequest);
    if (settings.skipWho !== 'off' && normalize(settings.skipCommand) === said) return settings;
  }
  return null;
}
