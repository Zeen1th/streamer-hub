import type { FirstBoardRow } from '../lib/firstChatter';

export const PROTOCOL_VERSION = 1;

export interface RpcEnvelope {
  v: number;
  id: string;
  kind: 'request' | 'response' | 'event';
  channel: string;
  payload?: unknown;
  error?: string;
}

export type PermissionLevel = 'everyone' | 'subscriber' | 'vip' | 'mod' | 'broadcaster';

/** The Windows 11 material behind the Fluent theme: Mica (opaque wallpaper tint), Mica Alt (stronger tint) or Acrylic (see-through blur). */
export type FluentBackdrop = 'mica' | 'mica-alt' | 'acrylic';

export type CounterAction = 'increase' | 'decrease' | 'reset';

export type WindowResizeEdge = 'top' | 'right' | 'bottom' | 'left' | 'top-left' | 'top-right' | 'bottom-right' | 'bottom-left';

export type KeybindModifier = 'ctrl' | 'alt' | 'shift' | 'meta';
export type KeybindTargetType = 'counter' | 'title';
export type KeybindAction = CounterAction | 'apply';

export interface KeybindChord {
  key: string;
  modifier?: KeybindModifier;
}

export interface ActionKeybind {
  id: string;
  enabled: boolean;
  targetType: KeybindTargetType;
  targetId: string;
  action: KeybindAction;
  chord: KeybindChord;
}

export interface KeybindRegistration {
  bindingId: string;
  status: 'registered' | 'disabled' | 'conflict' | 'unsupported' | 'orphaned';
  error?: string;
}

export interface KeybindState {
  bindings: ActionKeybind[];
  registrations: KeybindRegistration[];
}

export interface CounterCommandConfig {
  commandName: string;
  permission: PermissionLevel;
  cooldownSeconds: number;
}

/** The optional "set to a number" command (for example `!set 6000`). Off by default; counters saved before it existed have none. */
export interface CounterSetCommandConfig {
  enabled: boolean;
  commandName: string;
  permission: PermissionLevel;
  cooldownSeconds: number;
}

export interface CounterConfig {
  increase: CounterCommandConfig;
  decrease: CounterCommandConfig;
  reset: CounterCommandConfig;
  set?: CounterSetCommandConfig;
}

export interface Counter {
  id: string;
  /** Folder on the Commands page (its name). Missing = not in a folder. */
  folder?: string;
  name: string;
  count: number;
  commands: CounterConfig;
  obs: ObsOutputConfig;
  titleEnabled?: boolean;
  titleTemplate?: string;
  /** Automatic title: the stream also switches to this category whenever the title is updated. */
  titleCategory?: TwitchCategory | null;
}

export interface ObsOutputConfig {
  enabled: boolean;
  filePath: string;
  template: string;
}

export interface TwitchSettings {
  clientId: string;
  clientSecret: string;
}

export interface AutoReply {
  id: string;
  /** Folder on the Commands page (its name). Missing = not in a folder. */
  folder?: string;
  triggers: string[];
  response: string;
  enabled: boolean;
  responseEnabled?: boolean;
  cooldownSeconds: number;
  userCooldownSeconds?: number;
  titleActionEnabled?: boolean;
  titleTemplate?: string;
  /** Automatic title: the stream also switches to this category whenever the title is updated. */
  titleCategory?: TwitchCategory | null;
  titleStart?: number;
  titleCount?: number;
  titleIncreaseCommand?: string;
  titleDecreaseCommand?: string;
  themeActionEnabled?: boolean;
  themeActionMode?: 'light' | 'dark';
  titleCounters?: TitleCounter[];
  minimumRank?: PermissionLevel;
  aiUserCooldownSeconds?: number;
  /** 'regex' is only in rules saved before v0.4.32; it is read as 'anywhere'. */
  matchMode: 'exact' | 'startsWith' | 'contains' | 'anywhere' | 'regex';
  responseMode?: 'static' | 'ai';
  aiInstructions?: string;
  agentName?: string;
  agentRole?: string;
  agentContext?: string;
  aiModel?: string;
  aiProvider?: 'openrouter' | 'groq';
  aiMaxTokens?: number;
  aiFallback?: string;
  aiUserRestriction?: AiUserRestriction;
  aiTargetUsers?: string[];
  aiConditions?: AiConditionRule[];
  senderRole?: SenderChoice;
  aiWebSearch?: boolean;
  channelPointsRewardId?: string;
  channelPointsRewardTitle?: string;
}

export type AiUserRestriction = 'none' | 'allowlist' | 'blocklist';
export type AiConditionIfType = 'username' | 'role' | 'message_contains';
export type AiConditionThenType = 'instructions' | 'static_reply' | 'ignore';

export interface AiConditionRule {
  id: string;
  ifType: AiConditionIfType;
  ifValue: string;
  thenType: AiConditionThenType;
  thenValue: string;
}

export interface TitleCounter {
  id: string;
  start: number;
  count: number;
}

export interface AutoReplySettings {
  globalAiCooldownSeconds: number;
  globalAiUserCooldownSeconds: number;
}

export interface OpenRouterSettingsState {
  configured: boolean;
  groqConfigured: boolean;
}

export type ModerationAction =
  | 'smart_timeout'
  | 'timeout'
  | 'ban'
  | 'unban'
  | 'mod'
  | 'unmod'
  | 'vip'
  | 'unvip'
  | 'clear_chat'
  | 'shoutout'
  /** The viewer who redeems takes the target's VIP (a mod who does gives up the mod role). */
  | 'steal_vip';

export type SequenceStepType =
  | 'chat'
  | 'counter'
  | 'command'
  | 'wait'
  | 'moderation'
  | 'comment'
  | 'sound'
  | 'tts'
  | 'obs_text'
  | 'obs_image'
  | 'obs_clip'
  | 'video_request'
  | 'clip_request'
  | 'clip_create'
  | 'duel'
  | 'duel_streamer'
  | 'poll'
  | 'mic_mute'
  | 'if'
  | 'run_sequence';
/** What an If step checks. Duel conditions use the nearest earlier duel step, poll conditions the nearest earlier poll. */
export type SequenceIfCondition =
  | 'duel_challenger_won'
  | 'duel_opponent_won'
  | 'duel_no_winner'
  | 'poll_winner_is'
  | 'poll_tie'
  | 'poll_no_votes';
export type ClipSelection = 'top' | 'random' | 'recent';
export type ClipPeriod = 'week' | 'month' | 'year' | 'all';
export type OverlayPosition =
  | 'center'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'
  | 'top-center'
  | 'bottom-center'
  | 'fullscreen';
export type OverlayAnimation = 'bounce' | 'fade' | 'zoom' | 'slide-up' | 'slide-down' | 'none';
export type SequenceWaitUnit = 'seconds' | 'minutes';
export type SequenceTriggerType = 'channel_points' | 'chat' | 'both';

export type ActionTriggerType =
  | 'twitch_raid'
  | 'twitch_chat'
  | 'twitch_channel_points'
  | 'twitch_follow'
  | 'twitch_watch_streak'
  | 'timer';

/** How many of each thing a share file holds (or how many were added from it). */
export interface ShareCounts {
  counters: number;
  replies: number;
  sequences: number;
  overlays: number;
}

export interface ActionTrigger {
  id: string;
  type: ActionTriggerType;
  enabled: boolean;
  minViewers?: number;
  minStreak?: number;
  chatCommand?: string;
  /** Extra chat commands that start the same action. `chatCommand` stays the first one. */
  chatCommands?: string[];
  matchMode?: 'exact' | 'startsWith' | 'contains' | 'anywhere';
  /**
   * Chat trigger: who can use it. subscriber = subs, VIPs, mods and the streamer; vip = VIPs, mods and the streamer;
   * moderator = mods and the streamer. Missing = everyone.
   */
  chatPermission?: 'everyone' | 'subscriber' | 'vip' | 'moderator' | 'broadcaster';
  rewardId?: string;
  rewardTitle?: string;
  /** Timer trigger: send every N minutes. */
  intervalMinutes?: number;
  /** Timer trigger: chat messages needed since the last run (0 = always send). */
  minChatMessages?: number;
}

/** A gifted sub (count 1) or a bundle (count > 1). `tier` is the Twitch plan id: 1000, 2000, 3000. */
export type SettingsBackupKind = 'last' | 'pending' | 'snapshot' | 'before-restore';

export interface SettingsBackupInfo {
  name: string;
  kind: SettingsBackupKind;
  /** ISO timestamp of the copy. */
  modified: string;
  counters: number;
  replies: number;
  sequences: number;
  keybinds: number;
  bytes: number;
}

export type StatsBackupKind = 'last' | 'daily' | 'before-reset' | 'before-reset-everything';

/** One restorable copy of the leaderboard stats (Settings > Backups > Leaderboards). */
export interface StatsBackupInfo {
  name: string;
  kind: StatsBackupKind;
  /** ISO timestamp of the copy. */
  modified: string;
  /** Viewers in its all-time table. */
  users: number;
  bytes: number;
}

/** Reported once at startup when settings.json was damaged or missing. */
export interface SettingsRecovery {
  /** File the settings were restored from, or null when nothing could be restored. */
  restoredFrom: string | null;
  /** Name the unreadable settings.json was kept under, or null when the file was simply missing. */
  savedAs: string | null;
}

export interface TwitchGiftEvent {
  id: string;
  gifterName: string;
  gifterLogin: string;
  gifterId?: string | null;
  anonymous: boolean;
  count: number;
  tier: string;
  recipientName?: string | null;
  totalGifted: number;
  at: string;
}

/** A new subscription or a shared resub (USERNOTICE sub / resub). Gifted subs come as TwitchGiftEvent. */
export interface TwitchSubEvent {
  id: string;
  userName: string;
  userLogin: string;
  /** "1000", "2000", "3000" or "Prime". */
  tier: string;
  isPrime: boolean;
  /** Total months subscribed; 1 for a new sub. */
  months: number;
  at: string;
}

/** Bits cheered in a chat message. */
export interface TwitchCheerEvent {
  id: string;
  userName: string;
  userLogin: string;
  anonymous: boolean;
  bits: number;
  at: string;
}

export interface TwitchRaidEvent {
  fromUserId: string;
  fromUserName: string;
  fromUserLogin: string;
  viewers: number;
}

export interface TwitchFollowEvent {
  userId: string;
  userName: string;
  userLogin: string;
  followedAt: string;
}

export interface TwitchWatchStreakEvent {
  userId: string;
  userName: string;
  userLogin: string;
  streak: number;
  message?: string;
}

export interface ObsAudioSourceInfo {
  name: string;
  kind: string;
  muted: boolean;
}

/** Whether OBS is streaming. live is null (or missing) while OBS is not connected. */
export interface ObsStreamInfo {
  live?: boolean | null;
  /** Epoch milliseconds, on this PC's clock. */
  startedAt?: number | null;
  /** The start was seen happening; false when OBS was already streaming on connect. */
  fresh?: boolean;
}

export interface ObsWebsocketStatus {
  connected: boolean;
  /** Why the last attempt failed. */
  failure?: 'unreachable' | 'wrong_password' | 'server_disabled' | null;
  stream?: ObsStreamInfo;
  host: string;
  port: number;
  hasPassword: boolean;
  password?: string;
  autoConnect?: boolean;
  /** Not connected, and trying again every few seconds. */
  waiting?: boolean;
  error?: string;
}

export interface ObsAutoDetectResult {
  found: boolean;
  host: string;
  port: number;
  password?: string;
  authRequired: boolean;
  configPath?: string;
}

export interface SequenceStep {
  id: string;
  type: SequenceStepType;
  waitDuration?: number;
  waitUnit?: SequenceWaitUnit;
  chatMessage?: string;
  /** Chat step: post one random line instead of the whole message (lines of chatMessage, or of chatLinesFile). */
  chatRandom?: boolean;
  /** Chat step with chatRandom: a .txt file with one message per line, read each time the step runs. */
  chatLinesFile?: string;
  counterId?: string;
  counterAction?: CounterAction;
  commandTrigger?: string;
  moderationAction?: ModerationAction;
  targetUser?: string;
  durationSeconds?: number;
  /** Timeout / Smart Timeout: how many viewers named in the target ("@a @b @c") are timed out, 1 to 10. Missing = 1. */
  moderationMaxTargets?: number;
  reason?: string;
  /** Shield for Smart Timeout / Timeout / Ban: these viewers (and roles) are never punished by this step. */
  modProtectedUsers?: string[];
  modProtectedRoles?: Array<'moderator' | 'lead_moderator' | 'vip' | 'subscriber'>;
  /** Optional chat reply when the step skips a protected viewer. */
  modProtectedMessage?: string;
  /** VIP / Steal VIP: the VIP lasts this many streams, then it is removed (0 or missing = keeps it). */
  vipStreams?: number;
  /** Steal VIP: chat reply when it worked. Tokens {username} (the thief) {target}. Missing = the default. */
  stealVipMessage?: string;
  /** Steal VIP: chat reply when the target is not a VIP. Tokens {username} {target}. */
  stealVipNotVipMessage?: string;
  /** Reply for one specific protected viewer, keyed by lowercase login. Overrides `modProtectedMessage`. */
  modProtectedUserMessages?: Record<string, string>;
  commentText?: string;

  // Sound Effect
  soundPath?: string;
  soundVolume?: number;

  // Text-To-Speech
  ttsText?: string;
  ttsVoice?: string;
  ttsRate?: number;
  ttsPitch?: number;
  ttsVolume?: number;

  // OBS Text Output
  filePath?: string;
  fileContent?: string;

  // OBS Image / Picture Display
  imagePath?: string;
  imageUrl?: string;
  imageDurationSeconds?: number;
  imagePosition?: 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'top-center' | 'bottom-center' | 'fullscreen';
  position?: 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'top-center' | 'bottom-center' | 'fullscreen';
  imageAnimation?: 'bounce' | 'fade' | 'zoom' | 'slide-up' | 'slide-down' | 'none';
  animation?: 'bounce' | 'fade' | 'zoom' | 'slide-up' | 'slide-down' | 'none';
  imageScale?: number;
  /** Show picture/GIF/video: its own numbered browser source (image-overlay.html?slot=2) or "main". Missing = main (steps made before numbered sources). */
  imageSlot?: string;
  scale?: number;
  obsImageDestinationPath?: string;
  destinationPath?: string;
  /** Show image step with a video file (.mp4 / .webm / .mov): 0 to 1. Missing = 1. */
  imageVolume?: number;
  /** Show image step with a video file: play it to the end instead of for imageDurationSeconds. */
  imagePlayFullVideo?: boolean;

  // OBS Clip: play a clip from another channel (raider / shoutout target)
  /** Channel to take the clip from; `{target}` is the raider, or the name given to `!so`. */
  clipChannel?: string;
  clipSelection?: ClipSelection;
  clipPeriod?: ClipPeriod;
  /** Longest the clip may play, in seconds. */
  clipMaxSeconds?: number;
  /** Show the whole clip, however long it is (ignores `clipMaxSeconds`). */
  clipUseClipLength?: boolean;
  /** Create Clip step: what chat is told when the clip could not be made. */
  clipCreateFailMessage?: string;
  /**
   * Create Clip: what is posted in chat once the clip exists. Tokens: {username} {clip_url} {clip_count} {streamer}.
   * Empty = post nothing. Missing (steps made before this option) = post the default message, unless a later chat step
   * already posts the clip link.
   */
  clipAnnounceMessage?: string;
  /** Create Clip: title of the clip on Twitch. Tokens: {username} {streamer}. Max 100 characters. */
  clipTitle?: string;
  /** Create Clip: how long the clip is, 5 to 60 seconds (Twitch default 30). */
  clipLengthSeconds?: number;
  /** Create Clip: include the stream delay so the clip matches what viewers saw. */
  clipHasDelay?: boolean;
  /** 0 to 1. */
  clipVolume?: number;
  clipPosition?: OverlayPosition;
  clipAnimation?: OverlayAnimation;
  /** Percent of the screen width (10 to 100). */
  clipSize?: number;
  clipShowCaption?: boolean;
  /** Tokens: {channel} {clip_title} {clip_creator}. Empty = "Go follow {channel}!". */
  clipCaption?: string;
  /** Where the caption sits. Missing = below the clip (on its bottom edge when fullscreen). */
  clipCaptionPlacement?: 'below' | 'above' | 'overlay-bottom' | 'overlay-top';
  /** What is behind the caption text. Missing = the purple band. */
  clipCaptionBackground?: 'accent' | 'dark' | 'color' | 'none';
  /** #rrggbb, used when the background is 'color'. */
  clipCaptionColor?: string;
  /** 0 to 100, how solid a dark or colored band is. Missing = 85. */
  clipCaptionOpacity?: number;
  /** Hold the next sub-action until the clip is over. */
  clipWaitForEnd?: boolean;
  /** Chat command that stops this clip while it plays. Missing = "!so skip". */
  clipSkipCommand?: string;
  /** Who may use the skip command: off, everyone, mods, or the viewer who started it plus mods (default). */
  clipSkipWho?: 'off' | 'everyone' | 'mods' | 'requester_mods';

  // Video request: viewers ask for a YouTube video that plays on the image browser source
  /** Where the link comes from. Tokens allowed. Missing = "{input}". */
  videoInput?: string;
  /** manual (default) = waits for the streamer or a mod to approve; auto = plays without approval. */
  videoApproval?: 'manual' | 'auto';
  /** full = play the whole video; limit (default) = stop after videoMaxSeconds. */
  videoLengthMode?: 'full' | 'limit';
  /** 10 to 600. Missing = 60. */
  videoMaxSeconds?: number;
  /** 0 to 1. Missing = 0.8. */
  videoVolume?: number;
  videoPosition?: OverlayPosition;
  /** Percent of the screen width (10 to 100). Missing = 50. */
  videoSize?: number;
  /** Chat messages. Tokens: {username} {title} {position}. Empty = post nothing. Missing = default in the app language. */
  videoQueuedMessage?: string;
  videoWaitingMessage?: string;
  videoInvalidMessage?: string;
  videoApprovedMessage?: string;
  videoDeniedMessage?: string;
  /** Chat command that stops the video playing. Missing = "!skip". */
  videoSkipCommand?: string;
  /** Who may skip: off, everyone, mods, or the viewer who asked plus mods (default). */
  videoSkipWho?: 'off' | 'everyone' | 'mods' | 'requester_mods';
  /** Mod commands acting on the oldest waiting request ("!approve 2" = the second). Missing = "!approve" / "!deny". */
  videoApproveCommand?: string;
  videoDenyCommand?: string;

  /** Twitch clip request: viewers send a clip link that plays on its own browser source (see lib/clipRequestQueue). */
  clipRequest?: ClipRequestConfig;

  // Mini-Game: Timeout Duel
  duelMode?: 'random' | 'ai_trivia';
  duelOpponent?: string;
  duelTimeoutDuration?: number;
  duelTimerSeconds?: number;
  duelLanguage?: 'auto' | 'en' | 'ar';
  duelCategory?: string;
  duelInstructions?: string;
  duelMessageStart?: string;
  duelMessageWin?: string;
  duelMessageTimeout?: string;
  duelChallengerWinChance?: number;
  /** Viewers (and roles) who are off-limits for this duel; challengers get `duelProtectedMessage`. */
  duelProtectedUsers?: string[];
  duelProtectedRoles?: Array<'moderator' | 'lead_moderator' | 'vip' | 'subscriber'>;
  duelProtectedMessage?: string;
  /** Reply for one specific protected viewer, keyed by lowercase login. Overrides `duelProtectedMessage`. */
  duelProtectedUserMessages?: Record<string, string>;
  duelBroadcasterMuteSource?: string;
  duelStreamerWinMessage?: string;
  duelStreamerLoseMessage?: string;

  // Live Poll
  pollAction?: 'start' | 'end' | 'reset';
  pollQuestion?: string;
  pollOptions?: string[];
  pollDurationSeconds?: number;

  // Run another sequence as a sub-action
  sequenceId?: string;
  waitForSequence?: boolean;

  // If / Else (true-false branch on the latest mini game or poll result)
  ifCondition?: SequenceIfCondition;
  ifOption?: string;
  ifThen?: SequenceStep[];
  ifElse?: SequenceStep[];

  // Mute Mic / OBS Source Mute
  micMuteDurationSeconds?: number;
  micMuteSourceName?: string;
}

export interface CommandSequence {
  id: string;
  /** Folder on the Commands page (its name). Missing = not in a folder. */
  folder?: string;
  enabled: boolean;
  name: string;
  triggerType?: SequenceTriggerType;
  rewardTitle?: string;
  rewardId?: string;
  chatTrigger?: string;
  cooldownSeconds: number;
  /** Who sends this command's chat lines. Missing = the default sender. */
  senderRole?: SenderChoice;
  steps: SequenceStep[];
  triggers?: ActionTrigger[];
}

/** What the profile picker shows about one command profile (a complete set of counters, replies, sequences and keybinds). */
export interface ProfileSummary {
  id: string;
  name: string;
  counters: number;
  replies: number;
  sequences: number;
  keybinds: number;
}

export interface ProfilesState {
  profiles: ProfileSummary[];
  activeId: string;
  /** True once Starter has been added (it is never added again, even if deleted). */
  starterSeeded: boolean;
}

/** A whole profile, as sent when Starter is seeded. The host picks the id. */
export interface CommandProfileData {
  id?: string;
  name: string;
  counters: Counter[];
  autoReplies: AutoReply[];
  sequences: CommandSequence[];
  keybinds: ActionKeybind[];
}

export interface ChannelPointsRedemption {
  id: string;
  rewardId: string;
  rewardTitle: string;
  rewardCost?: number;
  userId: string;
  userName: string;
  userLogin: string;
  userInput?: string;
  redeemedAt: string;
}

/** The logged-in Twitch dashboard window that gives Lead Moderator back after a smart timeout. */
export interface TwitchDashboardState {
  enabled: boolean;
  /** The account the window is logged into, or null. */
  login: string | null;
  channel: string | null;
  /** The window must be logged into the streamer's own channel to change its roles. */
  matchesChannel: boolean;
}

export interface TwitchCategory {
  id: string;
  name: string;
  boxArtUrl?: string;
}

export interface TwitchRewardInfo {
  id: string;
  title: string;
  cost: number;
  prompt?: string;
  userInputRequired?: boolean;
}

export type ChatOverlayDisplayMode = 'stacked' | 'latest';
export type ChatOverlayTheme = 'light' | 'dark' | 'transparent' | 'neon' | 'ember';
export type ChatOverlayMessageStyle = 'rounded' | 'square';
export type ChatOverlayAnimation = 'slide' | 'fade' | 'pop' | 'glow' | 'flip' | 'off';
export type ChatOverlayFontFamily = 'barlow' | 'cairo' | 'cinzel' | 'jetbrains-mono' | 'system';
export type ChatOverlayAvatarShape = 'circle' | 'rounded' | 'square' | 'squircle';
export type ChatOverlayAlignment = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

export type ChatOverlayAvatarPosition = 'left' | 'right';
export type ChatOverlayIdentityDirection = 'ltr' | 'rtl';

/** The reference coordinate space the overlay is designed in. */
export const CHAT_OVERLAY_CANVAS = { width: 1920, height: 1080 } as const;

export type ChatOverlayFlowDirection = 'up' | 'down';
export type ChatOverlayShadow = 'off' | 'soft' | 'hard';
export type ChatOverlayColorMode = 'role' | 'custom';
export type ChatOverlayUsernameColorMode = 'role' | 'twitch' | 'custom';
export type ChatOverlayTextTransform = 'none' | 'uppercase' | 'lowercase';
export type ChatOverlayUsernamePosition = 'above' | 'inline';
export type ChatOverlayWrapMode = 'normal' | 'break-anywhere' | 'clip';
export type ChatOverlayBadgeStyle = 'text' | 'icon';
export type ChatOverlayBlockedWordAction = 'drop' | 'mask';

export interface ChatOverlayFontChoice {
  family: ChatOverlayFontFamily | 'custom';
  /** Only meaningful when `family` is 'custom'. Passed through to CSS font-family. */
  customName: string;
}

export interface ChatOverlayBlock {
  x: number;
  y: number;
  width: number;
  height: number;
  anchor: ChatOverlayAlignment;
}

export interface ChatOverlayFlow {
  maxMessages: number;
  /** 0 means messages never expire. Otherwise 3..600. */
  durationSeconds: number;
  displayMode: ChatOverlayDisplayMode;
  direction: ChatOverlayFlowDirection;
  gap: number;
  /** Percent. Multiplies every pixel dimension before it reaches CSS. */
  sizeScale: number;
}

export interface ChatOverlayBubble {
  background: { color: string; alpha: number };
  border: { width: number; color: string; radius: number };
  padding: { x: number; y: number };
  shadow: ChatOverlayShadow;
  shadowColor: string;
  /** Backdrop blur in px. 0 disables the filter entirely. */
  blur: number;
  accent: { width: number; colorMode: ChatOverlayColorMode; color: string };
}

export interface ChatOverlayUsernameStyle {
  show: boolean;
  font: ChatOverlayFontChoice;
  size: number;
  weight: number;
  letterSpacing: number;
  colorMode: ChatOverlayUsernameColorMode;
  color: string;
  transform: ChatOverlayTextTransform;
  position: ChatOverlayUsernamePosition;
}

export interface ChatOverlayTextStyle {
  font: ChatOverlayFontChoice;
  size: number;
  weight: number;
  color: string;
  lineHeight: number;
  letterSpacing: number;
  shadow: boolean;
  wrapMode: ChatOverlayWrapMode;
  /** 0 fills the block width. */
  maxWidth: number;
}

export interface ChatOverlayIdentityStyle {
  direction: ChatOverlayIdentityDirection;
}

export interface ChatOverlayAvatarStyle {
  show: boolean;
  size: number;
  shape: ChatOverlayAvatarShape;
  position: ChatOverlayAvatarPosition;
  /** Space between the avatar and the name/message beside it, in px. Overlays saved before this existed keep their old look (it used the bubble's horizontal padding). */
  gap: number;
  borderWidth: number;
  borderColorMode: ChatOverlayColorMode;
  borderColor: string;
}

export interface ChatOverlayBadgeStyleSettings {
  show: boolean;
  style: ChatOverlayBadgeStyle;
  size: number;
}

export interface ChatOverlayEmoteSettings {
  twitch: boolean;
  bttv: boolean;
  ffz: boolean;
  sevenTv: boolean;
  /** Percent, relative to text size. */
  sizeScale: number;
  /** Percent, extra scale applied when a message contains only emotes. */
  emoteOnlyScale: number;
}

export interface ChatOverlayFilterSettings {
  blockedUsernames: string[];
  /** Messages that are always shown, even when the sender is hidden or a filter would drop them. Exact text, or a trailing * for a start. */
  alwaysShowMessages: string[];
  hideCommands: boolean;
  hideBots: boolean;
  botList: string[];
  blockedWords: string[];
  blockedWordAction: ChatOverlayBlockedWordAction;
  /** 0 disables the check. */
  minLength: number;
  /** Show lines that came from the other channel's chat in a shared chat session. */
  showSharedChat: boolean;
  /** On shared lines, show which channel they came from (for example "via OtherChannel"). */
  showSharedSource: boolean;
}

/** When the small Twitch / TikTok icons show before each line. */
export type ChatOverlayPlatformIconMode = 'auto' | 'always' | 'never';
/** Where the platform icon sits: before the name, or before the message text. */
export type ChatOverlayPlatformIconPosition = 'name' | 'message';

export interface ChatOverlayTikTokEvents {
  gifts: boolean;
  follows: boolean;
  likes: boolean;
  joins: boolean;
}

/** Twitch + TikTok in one chat. Defaults leave a Twitch-only overlay exactly as it was. */
export interface ChatOverlayPlatformSettings {
  /** Show TikTok LIVE chat lines in this overlay. */
  showTikTok: boolean;
  /** auto = only while Twitch and TikTok are both connected (or both are on screen). */
  iconMode: ChatOverlayPlatformIconMode;
  iconPosition: ChatOverlayPlatformIconPosition;
  /** One name colour for every Twitch name; empty = each viewer's own colour. */
  twitchNameColor: string;
  /** One name colour for every TikTok name; empty = the overlay's name colour. */
  tiktokNameColor: string;
  /** Which TikTok events show as lines. */
  tiktokEvents: ChatOverlayTikTokEvents;
}

export interface ChatOverlayAnimationSettings {
  kind: ChatOverlayAnimation;
  durationMs: number;
}

export interface ChatOverlaySettings {
  version: 2;
  enabled: boolean;
  block: ChatOverlayBlock;
  flow: ChatOverlayFlow;
  bubble: ChatOverlayBubble;
  username: ChatOverlayUsernameStyle;
  text: ChatOverlayTextStyle;
  identity: ChatOverlayIdentityStyle;
  avatar: ChatOverlayAvatarStyle;
  badges: ChatOverlayBadgeStyleSettings;
  emotes: ChatOverlayEmoteSettings;
  filters: ChatOverlayFilterSettings;
  platforms: ChatOverlayPlatformSettings;
  animation: ChatOverlayAnimationSettings;
}

export interface ChatOverlayInstance {
  id: string;
  name: string;
  isMain?: boolean;
  settings: ChatOverlaySettings;
}

export interface ChatOverlaysSavePayload {
  overlay: ChatOverlayInstance;
}

export interface ChatOverlaysDeletePayload {
  id: string;
}

export interface UpdateState {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string;
  downloadUrl?: string;
  releaseNotes?: string;
}

/**
 * A Twitch emote occurrence from the IRC `emotes` tag.
 * `start` and `end` are INCLUSIVE code-point offsets into the message, not
 * UTF-16 code-unit offsets. Slicing must iterate `[...text]`.
 */
export interface EmoteRange {
  id: string;
  start: number;
  end: number;
}

export interface ChatMessage {
  id: string;
  username: string;
  displayName?: string;
  userLogin?: string;
  userId?: string;
  avatarUrl?: string;
  isBroadcaster: boolean;
  isMod: boolean;
  isLeadMod?: boolean;
  isVip: boolean;
  isSubscriber: boolean;
  message: string;
  timestamp: string;
  /** Twitch's own send time (the tmi-sent-ts tag) in epoch milliseconds; absent when the line had no tag. */
  sentAtMs?: number;
  /** Twitch's room-id: the chat room this line was delivered to. */
  roomId?: string;
  /** Twitch's source-room-id: the room the line was sent from (shared chat only). */
  sourceRoomId?: string;
  /** Display name of the other channel in a shared chat session, resolved by the host. */
  sourceChannel?: string;
  /** Profile picture of the other channel in a shared chat session, resolved by the host. */
  sourceAvatarUrl?: string;
  /** True when the line came from the other channel's chat during shared chat. */
  isSharedChat?: boolean;
  /** From the IRC `emotes` tag. Absent or empty when the message has none. */
  emotes?: EmoteRange[];
  /** From the IRC `color` tag. Absent when the user has not set one. */
  color?: string;
  /** From the IRC `custom-reward-id` tag when redeemed via Channel Points */
  customRewardId?: string;
  isSelf?: boolean;
  /** Where the line came from. Absent = Twitch. TikTok lines are display only and never run commands. */
  platform?: ChatPlatform;
  /** TikTok event lines (gift, follow, like, join). Absent for a normal chat line. */
  eventKind?: TikTokEventKind;
  /** Gifts in the streak, or likes sent. */
  eventCount?: number;
  /** The gift's name. */
  eventLabel?: string;
  /** The gift's picture. */
  eventImageUrl?: string;
}

export type ChatPlatform = 'twitch' | 'tiktok';
export type TikTokEventKind = 'gift' | 'follow' | 'like' | 'join';

export type TikTokConnectionState = 'idle' | 'checking' | 'offline' | 'connecting' | 'live' | 'error';
export type TikTokErrorCode = 'user-not-found' | 'rate-limited' | 'sign-failed' | 'network';

export interface TikTokStatus {
  state: TikTokConnectionState;
  username: string;
  roomId?: string;
  error?: TikTokErrorCode | string;
  detail?: string;
  /** ISO time the chat connection opened, while live. */
  since?: string;
}

export interface TikTokState {
  username: string;
  enabled: boolean;
  status: TikTokStatus;
}

export type ChatSenderRole = 'bot' | 'broadcaster';

/** Who sends a command's or reply's chat lines: the default sender, the streamer, the Main bot, or one bot by login ("bot:login"). */
export type SenderChoice = 'default' | 'broadcaster' | 'bot' | `bot:${string}`;

/** Adding a bot account, step by step (see BotAuthState in Contracts.cs). */
export interface BotAuthState {
  phase: 'idle' | 'starting' | 'waiting' | 'added' | 'failed';
  userCode: string;
  verificationUri: string;
  login: string;
  /** device-failed, login-failed, expired, is-streamer or token-invalid. */
  error: string;
  /** Twitch's own words, for the log. */
  detail: string;
  waitingForStreamer?: boolean;
}

/** One bot account added in the app. */
export interface BotAccountStatus {
  login: string;
  connected: boolean;
  /** Sends when a command just says "bot". */
  isMain: boolean;
  /** Counts on the Top lists and the chatter count. Off by default. */
  showOnLeaderboard: boolean;
  /** The example bot for testing. */
  simulated?: boolean;
}

export type ChatClearScope = 'message' | 'user' | 'all';

export interface ConnectionStatus {
  coreConnected: boolean;
  coreVersion: string;
  twitchConnected: boolean;
  twitchChannel: string;
  authRequired?: boolean;
  botAccountEnabled?: boolean;
  startupEnabled?: boolean;
  botConnected?: boolean;
  /** The Main bot's login. */
  botLogin?: string;
  /** Every bot account added in the app, Main first. */
  bots?: BotAccountStatus[];
  botAuth?: BotAuthState;
  preferredChatSender?: ChatSenderRole;
  activeChatSender?: ChatSenderRole;
  activeChatSenderLogin?: string;
}

export type LogKind =
  | 'chat'
  | 'trigger'
  | 'cooldown-denied'
  | 'permission-denied'
  | 'manual'
  | 'reset'
  | 'system'
  | 'obs-ok'
  | 'obs-error';

export interface LogPayload {
  id: string;
  timestamp: string;
  kind: LogKind;
  message: string;
  username?: string;
  count?: number;
}

export interface VoteOption {
  id: string;
  key: string;
  label: string;
  votes: number;
  color?: string;
  imageUrl?: string;
}

export interface PollState {
  id: string;
  title: string;
  options: VoteOption[];
  isActive: boolean;
  isEnded: boolean;
  allowChatVotes: boolean;
  allowChangeVote: boolean;
  durationSeconds: number;
  startedAt?: number;
  endedAt?: number;
  totalVotes: number;
  voters: Record<string, string>;
}

export interface GenerateAiPollPayload {
  topic: string;
  instructions?: string;
  optionCount?: number;
  language?: string;
}

export interface AiPollOptionDto {
  label: string;
  imageUrl?: string;
  color?: string;
}

export interface GenerateAiPollResponse {
  ok: boolean;
  title?: string;
  options?: AiPollOptionDto[];
  error?: string;
}

export const Channels = {
  WindowMinimize: 'window/minimize',
  ChatGetEmotes: 'chat/get-emotes',
  ChatGetGifts: 'chat/get-gifts',
  ChatSendInput: 'chat/send-input',
  WindowSetZoom: 'window/set-zoom',
  WindowSetBackdrop: 'window/set-backdrop',
  WindowMaximizeToggle: 'window/maximize-toggle',
  WindowClose: 'window/close',
  WindowIsMaximized: 'window/is-maximized',
  CoreGetStatus: 'core/get-status',
  CountersGetState: 'counters/get-state',
  CountersSetCount: 'counters/set-count',
  CountersSave: 'counters/save',
  CountersDelete: 'counters/delete',
  KeybindsGetState: 'keybinds/get-state',
  KeybindsSave: 'keybinds/save',
  ObsWrite: 'obs/write',
  DialogSaveFile: 'dialog/save-file',
  LogAppend: 'log/append',
  TwitchAuthorize: 'twitch/authorize',
  TwitchForget: 'twitch/forget',
  TwitchBotAuthorize: 'twitch/bot-authorize',
  TwitchBotForget: 'twitch/bot-forget',
  TwitchBotSimulate: 'twitch/bot-simulate',
  TwitchBotSetMain: 'twitch/bot-set-main',
  TikTokGetStatus: 'tiktok/get-status',
  TikTokConnect: 'tiktok/connect',
  TikTokDisconnect: 'tiktok/disconnect',
  TwitchBotAuthorizeCancel: 'twitch/bot-authorize-cancel',
  TwitchBotReconnect: 'twitch/bot-reconnect',
  TwitchBotSetLeaderboard: 'twitch/bot-set-leaderboard',
  SettingsGetState: 'settings/get-state',
  SettingsListBackups: 'settings/list-backups',
  SettingsRestoreBackup: 'settings/restore-backup',
  SettingsResetAll: 'settings/reset-all',
  StatsBackupSave: 'stats/backup-save',
  StatsBackupLoad: 'stats/backup-load',
  StatsBackupsList: 'stats/backups-list',
  StatsBackupRestore: 'stats/backup-restore',
  SettingsExportShare: 'settings/export-share',
  SettingsImportShareChoose: 'settings/import-share-choose',
  SettingsImportShareApply: 'settings/import-share-apply',
  SettingsSave: 'settings/save',
  ProfilesGetState: 'profiles/get-state',
  ProfilesSwitch: 'profiles/switch',
  ProfilesAdd: 'profiles/add',
  ProfilesDuplicate: 'profiles/duplicate',
  ProfilesRename: 'profiles/rename',
  ProfilesDelete: 'profiles/delete',
  ProfilesSeedStarter: 'profiles/seed-starter',
  ChatOverlayGetState: 'chat-overlay/get-state',
  ChatOverlaySaveSettings: 'chat-overlay/save-settings',
  ChatOverlayGetUrl: 'chat-overlay/get-url',
  SystemListFonts: 'system/list-fonts',
  OpenRouterGetState: 'openrouter/get-state',
  OpenRouterSave: 'openrouter/save',
  AutoRepliesGenerate: 'auto-replies/generate',
  WindowBeginDrag: 'window/begin-drag',
  WindowBeginResize: 'window/begin-resize',
  AutoRepliesGetState: 'auto-replies/get-state',
  AutoRepliesSettingsGet: 'auto-replies/settings-get',
  AutoRepliesSettingsSave: 'auto-replies/settings-save',
  AutoRepliesSave: 'auto-replies/save',
  AutoRepliesDelete: 'auto-replies/delete',
  SequencesGetState: 'sequences/get-state',
  SequencesSave: 'sequences/save',
  SequencesDelete: 'sequences/delete',
  TwitchChannelPointsGetRewards: 'twitch/channel-points-get-rewards',
  TwitchSendChatMessage: 'twitch/send-chat-message',
  TwitchGetTitle: 'twitch/get-title',
  TwitchUpdateTitle: 'twitch/update-title',
  TwitchSearchCategories: 'twitch/search-categories',
  TwitchSetCategory: 'twitch/set-category',
  TwitchGetTitleFilePath: 'twitch/get-title-file-path',
  TwitchCheckAvatar: 'twitch/check-avatar',
  TwitchModerationCheckMod: 'twitch/moderation/check-mod',
  TwitchModerationTimeout: 'twitch/moderation/timeout',
  TwitchModerationSmartTimeout: 'twitch/moderation/smart-timeout',
  TwitchModerationBan: 'twitch/moderation/ban',
  TwitchModerationUnban: 'twitch/moderation/unban',
  TwitchModerationMod: 'twitch/moderation/mod',
  TwitchModerationUnmod: 'twitch/moderation/unmod',
  TwitchModerationVip: 'twitch/moderation/vip',
  TwitchModerationUnvip: 'twitch/moderation/unvip',
  TwitchModerationStealVip: 'twitch/moderation/steal-vip',
  TwitchPinMessage: 'twitch/pin-message',
  PerksLoad: 'perks/load',
  PerksSave: 'perks/save',
  TwitchModerationClear: 'twitch/moderation/clear',
  TwitchModerationDeleteMessage: 'twitch/moderation/delete-message',
  TwitchModerationShoutout: 'twitch/moderation/shoutout',
  TwitchCreateClip: 'twitch/create-clip',
  TwitchGetStreamStatus: 'twitch/get-stream-status',
  ChatOverlayTestMessage: 'chat-overlay/test-message',
  ChatOverlayReload: 'chat-overlay/reload',
  ChatOverlaySetPreview: 'chat-overlay/set-preview',
  ChatOverlaysList: 'chat-overlays/list',
  ChatOverlaysSave: 'chat-overlays/save',
  ChatOverlaysDelete: 'chat-overlays/delete',
  ObsChatGetState: 'obs-chat/get-state',
  ObsChatSaveSettings: 'obs-chat/save-settings',
  ObsChatGetUrl: 'obs-chat/get-url',
  ObsChatReload: 'obs-chat/reload',
  ObsChatSetPreview: 'obs-chat/set-preview',
  UpdateCheck: 'update/check',
  UpdateInstall: 'update/install',
  VotesGetState: 'votes/get-state',
  VotesSave: 'votes/save',
  VotesReset: 'votes/reset',
  VotesGenerateAi: 'votes/generate-ai',
  AudioPlaySound: 'audio/play-sound',
  AudioMuteMic: 'audio/mute-mic',
  AudioSpeakTts: 'audio/speak-tts',
  DialogOpenFile: 'dialog/open-file',
  AlertsGetFfmpegStatus: 'alerts/get-ffmpeg-status',
  AlertsDownloadFfmpeg: 'alerts/download-ffmpeg',
  AlertsInspect: 'alerts/inspect',
  AlertsCompress: 'alerts/compress',
  AlertsCancel: 'alerts/cancel',
  AlertsOpenFolder: 'alerts/open-folder',
  AlertsOpenFile: 'alerts/open-file',
  AlertsSaveDroppedFile: 'alerts/save-dropped-file',
  AlertsGetTempSettings: 'alerts/get-temp-settings',
  AlertsSetTempSettings: 'alerts/set-temp-settings',
  AlertsDiscardTemp: 'alerts/discard-temp',
  DialogPickFolder: 'dialog/pick-folder',
  DialogPickTextFile: 'dialog/pick-text-file',
  DevLuckGet: 'dev-luck/get',
  PanelGetStatus: 'panel/status',
  PanelCreateCode: 'panel/create-code',
  PanelPublish: 'panel/publish',
  PanelDisconnect: 'panel/disconnect',
  TwitchDashboardGetState: 'twitch-dashboard/get-state',
  TwitchDashboardLogin: 'twitch-dashboard/login',
  TwitchDashboardLogout: 'twitch-dashboard/logout',
  TwitchDashboardSetEnabled: 'twitch-dashboard/set-enabled',
  TwitchDashboardOpenRoles: 'twitch-dashboard/open-roles',
  TwitchDashboardRetryLead: 'twitch-dashboard/retry-lead',
  FilesReadLines: 'files/read-lines',
  ChatOverlayShowImage: 'chat-overlay/show-image',
  ChatOverlayHideImage: 'chat-overlay/hide-image',
  ChatOverlayShowClip: 'chat-overlay/show-clip',
  ChatOverlayGetImageUrl: 'chat-overlay/get-image-url',
  ChatOverlayShowVideo: 'chat-overlay/show-video',
  ChatOverlayStopVideo: 'chat-overlay/stop-video',
  VideoGetInfo: 'video/get-info',
  /** Looks up a Twitch clip by its slug (Helix GET /clips?id=). */
  ClipRequestLookup: 'clip-request/lookup',
  /** Plays a requested clip on the clip request browser source. */
  ClipRequestShow: 'clip-request/show',
  ClipRequestStop: 'clip-request/stop',
  AiGenerateTrivia: 'ai/generate-trivia',
  ObsWebsocketGetStatus: 'obs/websocket-get-status',
  ObsWebsocketConnect: 'obs/websocket-connect',
  ObsWebsocketDisconnect: 'obs/websocket-disconnect',
  ObsWebsocketAutoDetect: 'obs/websocket-auto-detect',
  ObsWebsocketSetAutoConnect: 'obs/websocket-set-auto-connect',
  ObsGetAudioSources: 'obs/get-audio-sources',
  ObsMuteSource: 'obs/mute-source',
} as const;

export type ChannelName = (typeof Channels)[keyof typeof Channels];

export const Events = {
  CoreStatusChanged: 'core/status-changed',
  TwitchChatMessage: 'twitch/chat-message',
  /** TikTok LIVE lines: their own event, so they never reach commands, counters or stats. */
  TikTokChatMessage: 'tiktok/chat-message',
  TikTokStatusChanged: 'tiktok/status-changed',
  /** A profile resolved after its message was already published. */
  TwitchUserProfile: 'twitch/user-profile',
  /** A moderator deleted a message, timed out a user, or cleared chat. */
  TwitchChatCleared: 'twitch/chat-cleared',
  TwitchChannelPointsRedeemed: 'twitch/channel-points-redeemed',
  TwitchTitleChanged: 'twitch/title-changed',
  TwitchLeadModRestoreNeeded: 'twitch/lead-mod-restore-needed',
  TwitchLeadModRestored: 'twitch/lead-mod-restored',
  WindowMaximizedChanged: 'window/maximized-changed',
  CoreLog: 'core/log',
  KeybindTriggered: 'keybind/triggered',
  ProfilesChanged: 'profiles/changed',
  TwitchRaid: 'twitch/raid',
  TwitchEmotes: 'twitch/emotes',
  TwitchGift: 'twitch/gift',
  ChatNotice: 'chat/notice',
  TwitchFollow: 'twitch/follow',
  TwitchWatchStreak: 'twitch/watch-streak',
  TwitchSub: 'twitch/sub',
  TwitchCheer: 'twitch/cheer',
  ObsWebsocketStatusChanged: 'obs/websocket-status-changed',
  /** OBS started or stopped streaming, or its connection dropped (live: null). */
  ObsStreamChanged: 'obs/stream-changed',
  /** Twitch announced that the channel went live or offline. */
  TwitchStreamLive: 'twitch/stream-live',
  VotesChanged: 'votes/changed',
  AlertsProgress: 'alerts/progress',
  AlertsCompleted: 'alerts/completed',
  AlertsDownloadProgress: 'alerts/download-progress',
  AlertsFileDropped: 'alerts/file-dropped',
  /** The image browser source finished (or gave up on) a requested video. */
  OverlayVideoEnded: 'overlay/video-ended',
  /** The clip request browser source finished (or gave up on) a requested clip. */
  OverlayClipRequestEnded: 'overlay/clip-request-ended',
} as const;

export type EventName = (typeof Events)[keyof typeof Events];

export interface HostApi {
  [Channels.WindowMinimize]: { request: undefined; response: void };
  [Channels.WindowMaximizeToggle]: { request: undefined; response: { isMaximized: boolean } };
  [Channels.WindowClose]: { request: undefined; response: void };
  [Channels.ChatSendInput]: { request: { message: string; senderRole?: SenderChoice }; response: { ok: boolean; handled: boolean; message?: string } };
  [Channels.ChatGetGifts]: { request: undefined; response: TwitchGiftEvent[] };
  [Channels.ChatGetEmotes]: { request: undefined; response: Record<string, Record<string, string>> };
  [Channels.WindowSetZoom]: { request: { factor: number }; response: { ok: boolean } };
  [Channels.WindowSetBackdrop]: { request: { kind: FluentBackdrop }; response: { ok: boolean } };
  [Channels.WindowIsMaximized]: { request: undefined; response: { isMaximized: boolean } };
  [Channels.CoreGetStatus]: { request: undefined; response: ConnectionStatus };
  [Channels.CountersGetState]: { request: undefined; response: Counter[] };
  [Channels.CountersSetCount]: {
    request: { counterId: string; count: number; source: 'manual' | 'chat' | 'keybind' };
    response: { ok: boolean; count: number };
  };
  [Channels.CountersSave]: { request: { counter: Counter }; response: { ok: boolean } };
  [Channels.CountersDelete]: { request: { counterId: string }; response: { ok: boolean } };
  [Channels.KeybindsGetState]: { request: undefined; response: KeybindState };
  [Channels.KeybindsSave]: { request: { bindings: ActionKeybind[] }; response: KeybindState };
  [Channels.ObsWrite]: {
    request: { filePath: string; content: string };
    response: { ok: boolean; error?: string };
  };
  [Channels.DialogSaveFile]: { request: { defaultName: string; filter?: string; title?: string; initialDirectory?: string }; response: { path: string | null } };
  [Channels.LogAppend]: { request: LogPayload; response: { ok: boolean } };
  [Channels.TwitchAuthorize]: { request: undefined; response: { ok: boolean } };
  [Channels.TwitchForget]: { request: undefined; response: { ok: boolean } };
  [Channels.TwitchBotAuthorize]: { request: undefined; response: { ok: boolean } };
  [Channels.TwitchBotForget]: { request: { login?: string } | undefined; response: { ok: boolean } };
  [Channels.TwitchBotSetMain]: { request: { login: string }; response: { ok: boolean } };
  [Channels.TikTokGetStatus]: { request: void; response: TikTokState };
  [Channels.TikTokConnect]: { request: { username: string }; response: { ok: boolean; username?: string; error?: string } };
  [Channels.TikTokDisconnect]: { request: void; response: { ok: boolean } };
  /** Stops a bot login in progress, or clears its finished message. */
  [Channels.TwitchBotAuthorizeCancel]: { request: undefined; response: { ok: boolean } };
  [Channels.TwitchBotReconnect]: { request: { login: string }; response: { ok: boolean; error?: string } };
  [Channels.TwitchBotSetLeaderboard]: { request: { login: string; show: boolean }; response: { ok: boolean } };
  [Channels.TwitchBotSimulate]: {
    request: { enabled?: boolean; login?: string } | undefined;
    response: { ok: boolean; simulated: boolean; botLogin: string };
  };
  [Channels.SettingsGetState]: { request: undefined; response: { twitch: TwitchSettings; language: string; botAccountEnabled?: boolean; preferredChatSender?: ChatSenderRole; startupEnabled?: boolean; closeToTray?: boolean; recovery?: SettingsRecovery | null } };
  [Channels.ProfilesGetState]: { request: undefined; response: ProfilesState };
  [Channels.ProfilesSwitch]: { request: { id: string }; response: { ok: boolean; state: ProfilesState } };
  [Channels.ProfilesAdd]: { request: { name: string }; response: { ok: boolean; id?: string; state: ProfilesState } };
  [Channels.ProfilesDuplicate]: { request: { id: string; name: string }; response: { ok: boolean; id?: string; state: ProfilesState } };
  [Channels.ProfilesRename]: { request: { id: string; name: string }; response: { ok: boolean; state: ProfilesState } };
  [Channels.ProfilesDelete]: { request: { id: string }; response: { ok: boolean; state: ProfilesState } };
  [Channels.ProfilesSeedStarter]: { request: CommandProfileData; response: { ok: boolean; activated: boolean; state: ProfilesState } };
  [Channels.SettingsSave]: {
    request: { twitch: TwitchSettings; language: string; botAccountEnabled?: boolean; preferredChatSender?: ChatSenderRole; startupEnabled?: boolean; closeToTray?: boolean };
    response: { ok: boolean };
  };
  [Channels.ChatOverlayGetState]: { request: undefined; response: ChatOverlaySettings };
  [Channels.ChatOverlaySaveSettings]: { request: ChatOverlaySettings; response: { ok: boolean } };
  [Channels.ChatOverlayGetUrl]: { request: { overlayId?: string } | undefined; response: { url: string; dockUrl?: string } };
  [Channels.SystemListFonts]: { request: undefined; response: { fonts: string[] } };
  [Channels.OpenRouterGetState]: { request: undefined; response: OpenRouterSettingsState };
  [Channels.OpenRouterSave]: { request: { provider: 'openrouter' | 'groq'; apiKey: string | null }; response: { ok: boolean; configured: boolean } };
  [Channels.WindowBeginDrag]: { request: undefined; response: { ok: boolean } };
  [Channels.WindowBeginResize]: { request: { edge: WindowResizeEdge }; response: { ok: boolean } };
  [Channels.AutoRepliesGetState]: { request: undefined; response: AutoReply[] };
  [Channels.AutoRepliesSettingsGet]: { request: undefined; response: AutoReplySettings };
  [Channels.SettingsListBackups]: { request: undefined; response: { backups: SettingsBackupInfo[] } };
  [Channels.SettingsRestoreBackup]: { request: { name: string }; response: { ok: boolean; restarting?: boolean; error?: string } };
  [Channels.StatsBackupSave]: { request: { json: string; reason?: 'save' | 'reset' }; response: { ok: boolean } };
  [Channels.StatsBackupLoad]: { request: undefined; response: { json: string | null } };
  [Channels.StatsBackupsList]: { request: undefined; response: { backups: StatsBackupInfo[] } };
  [Channels.StatsBackupRestore]: { request: { name: string }; response: { ok: boolean; json: string | null; error?: string } };
  [Channels.SettingsResetAll]: { request: { webStorage: Record<string, string> }; response: { ok: boolean; restarting?: boolean; error?: string } };
  [Channels.SettingsExportShare]: {
    request: { commands: boolean; overlays: boolean };
    response: { ok: boolean; cancelled?: boolean; error?: string; path?: string } & Partial<ShareCounts>;
  };
  [Channels.SettingsImportShareChoose]: {
    request: undefined;
    response: { ok: boolean; cancelled?: boolean; error?: string; fileName?: string; appVersion?: string; exportedAt?: string } & Partial<ShareCounts>;
  };
  [Channels.SettingsImportShareApply]: {
    request: undefined;
    response: { ok: boolean; error?: string; restarting?: boolean; skipped?: number; clashes?: string[] } & Partial<ShareCounts>;
  };
  [Channels.AutoRepliesSettingsSave]: { request: AutoReplySettings; response: { ok: boolean } };
  [Channels.AutoRepliesSave]: { request: { rule: AutoReply }; response: { ok: boolean } };
  [Channels.AutoRepliesDelete]: { request: { ruleId: string }; response: { ok: boolean } };
  [Channels.AutoRepliesGenerate]: { request: { ruleId: string; message: ChatMessage; send?: boolean; overrideInstructions?: string; senderRole?: SenderChoice }; response: { ok: boolean; message?: string; usedFallback?: boolean; senderRole?: ChatSenderRole; senderLogin?: string; error?: string } };
  [Channels.SequencesGetState]: { request: undefined; response: CommandSequence[] };
  [Channels.SequencesSave]: { request: { sequence: CommandSequence }; response: { ok: boolean } };
  [Channels.SequencesDelete]: { request: { sequenceId: string }; response: { ok: boolean } };
  [Channels.TwitchChannelPointsGetRewards]: { request: undefined; response: { ok: boolean; rewards: TwitchRewardInfo[]; error?: string } };
  [Channels.TwitchSendChatMessage]: { request: { message: string; senderRole?: SenderChoice }; response: { ok: boolean; senderRole?: ChatSenderRole; senderLogin?: string; error?: string } };
  [Channels.TwitchGetTitle]: { request: undefined; response: { ok: boolean; title?: string | null; error?: string } };
  /** `gameId` also switches the category in the same Twitch call (automatic title with a category). */
  [Channels.TwitchUpdateTitle]: { request: { title: string; gameId?: string }; response: { ok: boolean; error?: string } };
  [Channels.TwitchSearchCategories]: { request: { query: string }; response: { ok: boolean; items: TwitchCategory[]; error?: string } };
  [Channels.TwitchSetCategory]: { request: { gameId: string }; response: { ok: boolean; error?: string } };
  [Channels.TwitchGetTitleFilePath]: { request: undefined; response: { path: string } };
  [Channels.TwitchCheckAvatar]: {
    request: { username?: string; userId?: string };
    response: {
      ok: boolean;
      userId?: string | null;
      username?: string | null;
      displayName?: string | null;
      avatarUrl?: string | null;
      error?: string | null;
    };
  };
  [Channels.TwitchModerationCheckMod]: {
    request: { target: string };
    response: { ok: boolean; isMod: boolean; error?: string };
  };
  [Channels.TwitchModerationTimeout]: {
    request: { target: string; durationSeconds?: number; reason?: string };
    response: { ok: boolean; error?: string };
  };
  [Channels.TwitchModerationSmartTimeout]: {
    request: { target: string; durationSeconds?: number; reason?: string };
    response: { ok: boolean; wasMod?: boolean; target?: string; error?: string };
  };
  [Channels.TwitchModerationBan]: {
    request: { target: string; reason?: string };
    response: { ok: boolean; error?: string };
  };
  [Channels.TwitchModerationUnban]: {
    request: { target: string };
    response: { ok: boolean; error?: string };
  };
  [Channels.TwitchModerationMod]: {
    request: { target: string };
    response: { ok: boolean; error?: string };
  };
  [Channels.TwitchModerationUnmod]: {
    request: { target: string };
    response: { ok: boolean; error?: string };
  };
  [Channels.TwitchModerationVip]: {
    request: { target: string };
    response: { ok: boolean; error?: string };
  };
  [Channels.TwitchModerationStealVip]: {
    request: { thief: string; target: string };
    /** error: TARGET_NOT_VIP, ALREADY_VIP, SAME_USER, THIEF_IS_BROADCASTER, or a Twitch message. */
    response: { ok: boolean; error?: string | null; thiefLostMod?: boolean };
  };
  [Channels.TwitchPinMessage]: {
    request: { messageId: string; durationSeconds?: number };
    response: { ok: boolean; error?: string | null };
  };
  [Channels.PerksLoad]: { request: void; response: { json?: string | null } };
  [Channels.PerksSave]: { request: { json: string }; response: { ok: boolean; error?: string | null } };
  [Channels.TwitchModerationUnvip]: {
    request: { target: string };
    response: { ok: boolean; error?: string };
  };
  [Channels.TwitchModerationClear]: {
    request: undefined;
    response: { ok: boolean; error?: string };
  };
  [Channels.TwitchModerationDeleteMessage]: {
    request: { messageId: string };
    response: { ok: boolean; error?: string };
  };
  [Channels.TwitchGetStreamStatus]: { request: undefined; response: { ok: boolean; live: boolean; startedAt?: string | null; error?: string | null } };
  [Channels.TwitchCreateClip]: { request: CreateClipRequest | undefined; response: CreateClipResponse };
  [Channels.TwitchModerationShoutout]: {
    request: { target: string };
    response: { ok: boolean; error?: string };
  };
  [Channels.ChatOverlayTestMessage]: {
    request: Partial<ChatMessage> & { message: string; username: string };
    response: { ok: boolean; error?: string };
  };
  [Channels.ChatOverlayReload]: { request: { overlayId?: string } | undefined; response: { ok: boolean } };
  [Channels.ChatOverlaySetPreview]: { request: { enabled: boolean; overlayId?: string; messages?: Partial<ChatMessage>[] }; response: { ok: boolean } };
  [Channels.ChatOverlaysList]: { request: undefined; response: { overlays: ChatOverlayInstance[] } };
  [Channels.ChatOverlaysSave]: { request: ChatOverlaysSavePayload; response: { ok: boolean; error?: string } };
  [Channels.ChatOverlaysDelete]: { request: ChatOverlaysDeletePayload; response: { ok: boolean; error?: string } };
  [Channels.ObsChatGetState]: { request: undefined; response: ChatOverlaySettings };
  [Channels.ObsChatSaveSettings]: { request: ChatOverlaySettings; response: { ok: boolean } };
  [Channels.ObsChatGetUrl]: { request: undefined; response: { url: string } };
  [Channels.ObsChatReload]: { request: undefined; response: { ok: boolean } };
  [Channels.ObsChatSetPreview]: { request: { enabled: boolean; messages?: Partial<ChatMessage>[] }; response: { ok: boolean } };
  [Channels.UpdateCheck]: { request: undefined; response: UpdateState };
  [Channels.UpdateInstall]: { request: { downloadUrl: string }; response: { ok: boolean; error?: string } };
  [Channels.VotesGetState]: { request: undefined; response: { poll: PollState; url: string } };
  [Channels.VotesSave]: { request: { poll: PollState }; response: { ok: boolean; poll?: PollState } };
  [Channels.VotesReset]: { request: undefined; response: { ok: boolean; poll?: PollState } };
  [Channels.VotesGenerateAi]: { request: GenerateAiPollPayload; response: GenerateAiPollResponse };
  [Channels.AudioPlaySound]: { request: { soundPath: string; volume?: number }; response: { ok: boolean; error?: string } };
  [Channels.AudioMuteMic]: { request: { durationSeconds: number }; response: { ok: boolean; error?: string } };
  [Channels.AudioSpeakTts]: { request: { text: string; voiceName?: string; rate?: number; pitch?: number; volume?: number }; response: { ok: boolean; audioBase64?: string; playedOnHost?: boolean; error?: string } };
  [Channels.DialogOpenFile]: { request: { filter?: string; title?: string }; response: { path: string | null } };
  [Channels.AlertsGetFfmpegStatus]: { request: undefined; response: FfmpegStatus };
  [Channels.AlertsDownloadFfmpeg]: { request: undefined; response: { ok: boolean; status: FfmpegStatus } };
  [Channels.AlertsInspect]: { request: { inputPath: string }; response: { ok: boolean; info?: AlertMediaInfo; error?: string } };
  [Channels.AlertsCompress]: { request: CompressAlertPayload; response: { ok: boolean; error?: string } };
  [Channels.AlertsCancel]: { request: undefined; response: { ok: boolean } };
  [Channels.AlertsOpenFolder]: { request: { path: string }; response: { ok: boolean } };
  [Channels.AlertsOpenFile]: { request: { path: string }; response: { ok: boolean } };
  [Channels.AlertsGetTempSettings]: { request: undefined; response: AlertTempSettings };
  [Channels.AlertsSetTempSettings]: { request: { keepTempFiles: boolean; directory?: string | null }; response: AlertTempSettings & { ok: boolean; error?: string } };
  [Channels.AlertsDiscardTemp]: { request: { path: string }; response: { ok: boolean; deleted: boolean } };
  [Channels.DialogPickFolder]: { request: { title?: string; initialPath?: string }; response: { path: string | null } };
  [Channels.DialogPickTextFile]: { request: { title?: string }; response: { path: string | null } };
  [Channels.DevLuckGet]: { request: undefined; response: { enabled: boolean; chance: number } };
  [Channels.PanelGetStatus]: { request: undefined; response: { hasCode: boolean; paired: boolean; channelId: string | null; matches: boolean | null; lastPublishAt: string | null; lastError: string | null } };
  [Channels.PanelCreateCode]: { request: undefined; response: { ok: boolean; code?: string; error?: string } };
  [Channels.PanelPublish]: { request: { rows: FirstBoardRow[]; at: number; dryRun?: boolean }; response: { ok: boolean; error?: string | null; channelId?: string | null } };
  [Channels.PanelDisconnect]: { request: undefined; response: { ok: boolean; error?: string | null } };
  [Channels.TwitchDashboardGetState]: { request: undefined; response: TwitchDashboardState };
  [Channels.TwitchDashboardLogin]: { request: undefined; response: { ok: boolean } };
  [Channels.TwitchDashboardLogout]: { request: undefined; response: TwitchDashboardState };
  [Channels.TwitchDashboardSetEnabled]: { request: { enabled: boolean }; response: TwitchDashboardState };
  [Channels.TwitchDashboardOpenRoles]: { request: undefined; response: { ok: boolean } };
  [Channels.TwitchDashboardRetryLead]: { request: { login: string }; response: { ok: boolean; error?: string | null } };
  [Channels.FilesReadLines]: { request: { path: string }; response: { ok: boolean; lines?: string[]; error?: string } };
  [Channels.AlertsSaveDroppedFile]: { request: { fileName: string; fileBase64: string }; response: { ok: boolean; filePath?: string; error?: string } };
  [Channels.ChatOverlayShowImage]: { request: ShowOverlayImagePayload; response: { ok: boolean; error?: string } };
  [Channels.ChatOverlayHideImage]: { request: undefined; response: { ok: boolean } };
  [Channels.ChatOverlayShowClip]: { request: ShowOverlayClipRequest; response: ShowOverlayClipResponse };
  [Channels.ChatOverlayGetImageUrl]: { request: undefined; response: { url: string } };
  [Channels.ChatOverlayShowVideo]: { request: ShowOverlayVideoPayload; response: { ok: boolean; error?: string | null } };
  [Channels.ChatOverlayStopVideo]: { request: { requestId?: string } | undefined; response: { ok: boolean } };
  [Channels.VideoGetInfo]: { request: { videoId: string }; response: { ok: boolean; title?: string | null; author?: string | null; error?: string | null } };
  [Channels.ClipRequestLookup]: { request: { slug: string }; response: ClipRequestLookupResponse };
  [Channels.ClipRequestShow]: { request: ShowClipRequestPayload; response: { ok: boolean; error?: string | null } };
  [Channels.ClipRequestStop]: { request: { requestId?: string } | undefined; response: { ok: boolean } };
  [Channels.AiGenerateTrivia]: { request: GenerateGamingQuestionPayload | undefined; response: GenerateGamingQuestionResponse };
  [Channels.ObsWebsocketGetStatus]: { request: undefined; response: ObsWebsocketStatus };
  [Channels.ObsWebsocketConnect]: { request: { host?: string; port?: number; password?: string; autoConnect?: boolean }; response: { ok: boolean; error?: string } };
  [Channels.ObsWebsocketDisconnect]: { request: undefined; response: { ok: boolean } };
  [Channels.ObsWebsocketAutoDetect]: { request: undefined; response: ObsAutoDetectResult };
  [Channels.ObsWebsocketSetAutoConnect]: { request: { enabled: boolean }; response: { ok: boolean } };
  [Channels.ObsGetAudioSources]: { request: undefined; response: { ok: boolean; sources: ObsAudioSourceInfo[]; connected?: boolean; error?: string } };
  [Channels.ObsMuteSource]: { request: { sourceName?: string; durationSeconds: number; streamerMic?: boolean }; response: { ok: boolean; error?: string; fallback?: boolean; alreadyMuted?: boolean } };
}

export interface ShowOverlayImagePayload {
  imageUrl?: string;
  imagePath?: string;
  durationSeconds?: number;
  position?: 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'top-center' | 'bottom-center' | 'fullscreen';
  animation?: 'bounce' | 'fade' | 'zoom' | 'slide-up' | 'slide-down' | 'none';
  imageScale?: number;
  scale?: number;
  obsImageDestinationPath?: string;
  destinationPath?: string;
  /** Video files only: 0 to 1. */
  imageVolume?: number;
  /** Video files only: play to the end instead of for durationSeconds. */
  imagePlayFullVideo?: boolean;
  /** Which image source shows it: a number, or main (missing). */
  slot?: string;
}

/** A viewer's YouTube video, sent to the image browser source (`show-video`). */
export interface ShowOverlayVideoPayload {
  requestId: string;
  videoId: string;
  startSeconds: number;
  /** Seconds of playing time before it is cut. 0 = the whole video. */
  maxSeconds: number;
  volume: number;
  position: OverlayPosition;
  /** Percent of the screen width (10 to 100). */
  size: number;
  title: string;
  requestedBy: string;
}

export type VideoEndReason = 'ended' | 'cutoff' | 'error' | 'stopped';

/** What a clip request command lets the streamer set. Missing fields use the defaults in lib/clipRequestQueue. */
export interface ClipRequestConfig {
  /** Where the link comes from. Tokens allowed. Missing = "{input}". */
  input?: string;
  /** Who may request: viewers with any of these roles. Missing = everyone; empty = only the streamer, who always may. */
  allowedRoles?: Array<'subscriber' | 'vip' | 'moderator'>;
  /** Most clips waiting at once (1 to 100). */
  maxQueue?: number;
  /** Most clips one viewer can have waiting or on screen (0 = no limit). */
  maxPerUser?: number;
  /** Longest clip taken, in seconds (5 to 60; 60 = any clip). */
  maxSeconds?: number;
  /** any = clips from any channel; own = only clips from the streamer's channel. */
  channels?: 'any' | 'own';
  /** Channel logins whose clips are refused. */
  blockedChannels?: string[];
  /** Seconds a viewer waits between requests, and between any two requests. Mods and the streamer skip both. */
  userCooldownSeconds?: number;
  globalCooldownSeconds?: number;
  volume?: number;
  position?: OverlayPosition;
  animation?: OverlayAnimation;
  /** Percent of the screen width (10 to 100). */
  size?: number;
  showCaption?: boolean;
  /** Tokens: {title} {username} {channel} {creator}. */
  caption?: string;
  captionPlacement?: string;
  captionBackground?: string;
  captionColor?: string;
  captionOpacity?: number;
  /** Chat command that skips the clip on screen. Missing = "!skipclip". */
  skipCommand?: string;
  skipWho?: 'off' | 'everyone' | 'mods' | 'requester_mods';
  /** Chat messages by kind (see ClipRequestMessageKind). Empty = post nothing; missing = default in the app language. */
  messages?: Partial<Record<string, string>>;
}

export interface ClipRequestLookupResponse {
  ok: boolean;
  /** NOT_FOUND (no such clip, or deleted), BAD_CLIP, TWITCH IS NOT CONNECTED, or Twitch's error text. */
  error?: string | null;
  clip?: {
    id: string;
    title: string;
    broadcasterId?: string | null;
    broadcasterName: string;
    broadcasterLogin?: string | null;
    isOwnChannel: boolean;
    creatorName?: string | null;
    durationSeconds: number;
    thumbnailUrl?: string | null;
    viewCount?: number;
  } | null;
}

/** A requested clip for the clip request browser source. The host finds the playable file. */
export interface ShowClipRequestPayload {
  requestId: string;
  clipId: string;
  title: string;
  channel: string;
  /** Seconds the overlay plays it before it reports the end itself. */
  durationSeconds: number;
  volume: number;
  position: OverlayPosition;
  animation: OverlayAnimation;
  size: number;
  /** Already filled. Empty = no caption. */
  caption: string;
  captionPlacement?: string;
  captionBackground?: string;
  captionColor?: string;
  captionOpacity?: number;
  thumbnailUrl?: string | null;
}

/** What the clip request page receives: the payload plus the file the host found (null = Twitch's embed). */
export interface ClipRequestOverlayPayload extends ShowClipRequestPayload {
  videoUrl?: string | null;
}

export interface OverlayVideoEndedEvent {
  requestId: string;
  reason: VideoEndReason | string;
}

/** Sent to the host, which picks the clip from `channel` and pushes it to the clip/image browser source. */
export interface ShowOverlayClipRequest {
  channel: string;
  selection?: ClipSelection;
  period?: ClipPeriod;
  maxSeconds?: number;
  useClipLength?: boolean;
  volume?: number;
  position?: OverlayPosition;
  animation?: OverlayAnimation;
  size?: number;
  showCaption?: boolean;
  caption?: string;
  captionPlacement?: string;
  captionBackground?: string;
  captionColor?: string;
  captionOpacity?: number;
}

export interface CreateClipRequest {
  title?: string;
  durationSeconds?: number;
  hasDelay?: boolean;
}

export interface CreateClipResponse {
  ok: boolean;
  id?: string | null;
  url?: string | null;
  title?: string | null;
  /** MISSING_SCOPE (reconnect Twitch), CHANNEL_OFFLINE, or a Twitch message. */
  error?: string | null;
}

export interface ShowOverlayClipResponse {
  ok: boolean;
  /** NO_CLIPS, NO_CHANNEL, USER_NOT_FOUND, or a Twitch error. */
  error?: string | null;
  /** How long the clip will play on screen. */
  durationSeconds: number;
  title?: string | null;
}

/** What the browser source receives for `show-clip`. */
export interface ShowOverlayClipPayload {
  clipId: string;
  /** Direct video file when Twitch's thumbnail lets us derive one; otherwise the embedded player is used. */
  videoUrl?: string | null;
  title: string;
  channel: string;
  durationSeconds: number;
  volume: number;
  position: OverlayPosition;
  animation: OverlayAnimation;
  size: number;
  caption: string;
  /** Missing in payloads from older hosts; the page then uses the old look. */
  captionPlacement?: string;
  captionBackground?: string;
  captionColor?: string;
  captionOpacity?: number;
}

export interface GenerateGamingQuestionPayload {
  category?: string;
  language?: 'en' | 'ar' | 'auto';
  difficulty?: 'easy' | 'medium' | 'hard';
  customInstructions?: string;
  recentQuestions?: string[];
}

export interface GenerateGamingQuestionResponse {
  ok: boolean;
  question: string;
  answer: string;
  acceptableAnswers: string[];
  error?: string;
}

export interface FfmpegStatus {
  available: boolean;
  path?: string | null;
  version?: string | null;
}

export interface AlertMediaInfo {
  filePath: string;
  fileSizeBytes: number;
  durationSeconds: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  audioCodec: string;
  hasAlpha: boolean;
}

export interface CompressionProgress {
  percent: number;
  fps: number;
  sizeBytes: number;
  speed: string;
  currentSeconds: number;
  totalSeconds: number;
}

export interface CompressionResult {
  success: boolean;
  inputPath: string;
  outputPath: string;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  durationSeconds: number;
  error?: string | null;
}

export interface CompressAlertPayload {
  inputPath: string;
  outputPath?: string;
  targetSizeMb?: number;
  customCrf?: number;
  customMaxBitrateK?: number;
  lumaKeyEnabled?: boolean;
  rotation?: 0 | 90 | 180 | 270;
  outputHeight?: number;
  keyType?: 'luma' | 'color';
  keyColor?: string;
  lumaKeyMode?: 'dark' | 'bright' | 'custom';
  lumaThreshold?: number;
  lumaTolerance?: number;
  lumaSoftness?: number;
  lumaInvert?: boolean;
  lumaChoke?: number;
  lumaGamma?: number;
  lumaOpacity?: number;
  outputFormat?: 'webm' | 'mov';
}

export interface AlertTempSettings {
  keepTempFiles: boolean;
  directory: string | null;
  effectiveDirectory: string;
}

export interface EventMap {
  [Events.CoreStatusChanged]: ConnectionStatus;
  [Events.TwitchChatMessage]: ChatMessage;
  [Events.TikTokChatMessage]: ChatMessage;
  [Events.TikTokStatusChanged]: TikTokStatus;
  [Events.TwitchUserProfile]: { userId: string; avatarUrl: string; color?: string };
  [Events.TwitchChatCleared]: { scope: 'message' | 'user' | 'all'; id?: string };
  [Events.TwitchChannelPointsRedeemed]: ChannelPointsRedemption;
  [Events.TwitchTitleChanged]: { title: string };
  /** `reason`: off, no-channel, not-logged-in, wrong-account, or why the dashboard window could not do it. */
  [Events.TwitchLeadModRestoreNeeded]: { login: string; reason?: string };
  [Events.TwitchLeadModRestored]: { login: string };
  [Events.WindowMaximizedChanged]: { isMaximized: boolean };
  [Events.CoreLog]: { message: string };
  [Events.KeybindTriggered]: { bindingId: string };
  [Events.ProfilesChanged]: ProfilesState;
  [Events.TwitchRaid]: TwitchRaidEvent;
  [Events.TwitchGift]: TwitchGiftEvent;
  [Events.TwitchEmotes]: Record<string, Record<string, string>>;
  [Events.ChatNotice]: { message: string; ok: boolean };
  [Events.TwitchFollow]: TwitchFollowEvent;
  [Events.TwitchWatchStreak]: TwitchWatchStreakEvent;
  [Events.TwitchSub]: TwitchSubEvent;
  [Events.TwitchCheer]: TwitchCheerEvent;
  [Events.ObsWebsocketStatusChanged]: { connected: boolean };
  [Events.ObsStreamChanged]: ObsStreamInfo;
  [Events.TwitchStreamLive]: { live: boolean; startedAt?: string | null };
  [Events.VotesChanged]: PollState;
  [Events.AlertsProgress]: CompressionProgress;
  [Events.AlertsCompleted]: CompressionResult;
  [Events.AlertsDownloadProgress]: { percent: number };
  [Events.AlertsFileDropped]: { filePath: string };
  [Events.OverlayVideoEnded]: OverlayVideoEndedEvent;
  [Events.OverlayClipRequestEnded]: OverlayVideoEndedEvent;
}


