import type { BotAccountStatus, BotAuthState, CommandProfileData, ProfilesState, ActionKeybind, AiPollOptionDto, AutoReply, AutoReplySettings, ChannelPointsRedemption, ChatMessage, ChatOverlayInstance, ChatOverlaySettings, CommandSequence, CompressAlertPayload, ConnectionStatus, Counter, GenerateAiPollPayload, GenerateGamingQuestionPayload, PollState, RpcEnvelope, ShowOverlayClipRequest, ShowOverlayImagePayload, ShowOverlayVideoPayload, ShowClipRequestPayload, ClipRequestLookupResponse, TwitchCategory, TwitchDashboardState, TwitchRewardInfo, TikTokStatus, TwitchSettings, VideoEndReason } from './contracts';
import { Channels, Events, PROTOCOL_VERSION } from './contracts';
import type { Transport } from './transport';
import { createDefaultChatOverlaySettings } from '../lib/chatOverlay';

const MOCK_CATEGORIES: TwitchCategory[] = [
  { id: '516575', name: 'VALORANT' },
  { id: '27471', name: 'Minecraft' },
  { id: '33214', name: 'Fortnite' },
  { id: '509658', name: 'Just Chatting' },
  { id: '21779', name: 'League of Legends' },
  { id: '32399', name: 'Counter-Strike' },
  { id: '32982', name: 'Grand Theft Auto V' },
  { id: '2011938005', name: 'EA Sports FC 25' },
  { id: '512710', name: 'Call of Duty: Warzone' },
  { id: '511224', name: 'Apex Legends' },
  { id: '29595', name: 'Dota 2' },
  { id: '18122', name: 'World of Warcraft' },
];

const STORAGE_KEY = 'streamer-hub-mock-counters';
const LEGACY_STORAGE_KEY = 'streamer-hub-mock-state';
const TWITCH_STORAGE_KEY = 'streamer-hub-mock-settings';
const AUTO_REPLY_STORAGE_KEY = 'streamer-hub-mock-auto-replies';
const SEQUENCES_STORAGE_KEY = 'streamer-hub-mock-sequences';
const KEYBIND_STORAGE_KEY = 'streamer-hub-mock-keybinds';
const PROFILES_STORAGE_KEY = 'streamer-hub-mock-profiles';
const AUTO_REPLY_SETTINGS_STORAGE_KEY = 'streamer-hub-mock-auto-reply-settings';
const CHAT_OVERLAY_SETTINGS_STORAGE_KEY = 'streamer-hub-mock-chat-overlay-settings';
const CHAT_OVERLAYS_STORAGE_KEY = 'streamer-hub-mock-chat-overlays';
const OBS_CHAT_SETTINGS_STORAGE_KEY = 'streamer-hub-mock-obs-chat-settings';
const STATS_BACKUP_STORAGE_KEY = 'streamer-hub-mock-stats-backup';
const CHAT_OVERLAY_URL = 'http://127.0.0.1:49178/chat-overlay.html';
const OBS_CHAT_DOCK_URL = 'http://127.0.0.1:49178/obs-chat.html';
const DEFAULT_CHAT_OVERLAY_SETTINGS: ChatOverlaySettings = createDefaultChatOverlaySettings();

interface MockSettings {
  clientId: string;
  clientSecret: string;
  language: string;
  botAccountEnabled?: boolean;
  preferredChatSender?: 'bot' | 'broadcaster';
}

function migrateLegacyCounters(): Counter[] | null {
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      count?: number;
      config?: { commandName?: string; permission?: Counter['commands']['increase']['permission']; cooldownSeconds?: number };
      obs?: Counter['obs'];
    };
    if (typeof parsed.count !== 'number') return null;
    const commandName = parsed.config?.commandName ?? 'deaths';
    const permission = parsed.config?.permission ?? 'everyone';
    const cooldown = parsed.config?.cooldownSeconds ?? 10;
    return [
      {
        id: crypto.randomUUID(),
        name: 'Deaths',
        count: parsed.count,
        commands: {
          increase: { commandName, permission, cooldownSeconds: cooldown },
          decrease: { commandName: `${commandName}down`, permission, cooldownSeconds: cooldown },
          reset: { commandName: `${commandName}reset`, permission, cooldownSeconds: 0 },
        },
        obs: parsed.obs ?? { enabled: false, filePath: '', template: 'Deaths: {count}' },
      },
    ];
  } catch {
    return null;
  }
}

interface MockStatsSnapshot {
  name: string;
  kind: 'last' | 'daily' | 'before-reset';
  modified: string;
  json: string;
}

/** The host's stats.json stand-in: lives in its own localStorage key, so clearing the page's stats key still leaves a copy. */
function readMockStatsBackup(): { main: string | null; snaps: MockStatsSnapshot[] } {
  try {
    const raw = localStorage.getItem(STATS_BACKUP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { main?: string | null; snaps?: MockStatsSnapshot[] };
      return { main: parsed.main ?? null, snaps: Array.isArray(parsed.snaps) ? parsed.snaps : [] };
    }
  } catch {
    // fall through to empty
  }
  return { main: null, snaps: [] };
}

function writeMockStatsBackup(state: { main: string | null; snaps: MockStatsSnapshot[] }): void {
  try {
    localStorage.setItem(STATS_BACKUP_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // storage full
  }
}

function countMockUsers(json: string): number {
  try {
    const all = (JSON.parse(json) as { allTime?: Record<string, unknown> }).allTime;
    return all && typeof all === 'object' ? Object.keys(all).length : 0;
  } catch {
    return 0;
  }
}

export class MockHost {
  private alertTemp: { keepTempFiles: boolean; directory: string | null } = { keepTempFiles: false, directory: null };
  private counters: Counter[];
  private autoReplies: AutoReply[];
  private autoReplySettings: AutoReplySettings;
  private sequences: CommandSequence[];
  private keybinds: ActionKeybind[];
  private chatOverlaySettings: ChatOverlaySettings;
  private chatOverlays: ChatOverlayInstance[];
  private obsChatSettings: ChatOverlaySettings;
  private activePoll: PollState = {
    id: 'default',
    title: 'Next Game?',
    options: [
      { id: '1', key: '1', label: 'Elden Ring', votes: 12, color: '#8b5cf6' },
      { id: '2', key: '2', label: 'Cyberpunk 2077', votes: 9, color: '#06b6d4' },
      { id: '3', key: '3', label: 'Hollow Knight', votes: 5, color: '#ec4899' },
    ],
    isActive: false,
    isEnded: false,
    allowChatVotes: true,
    allowChangeVote: true,
    durationSeconds: 0,
    totalVotes: 26,
    voters: {},
  };
  private readonly listeners = new Set<(message: RpcEnvelope) => void>();
  private isMaximized = false;
  private twitchConnected = true;
  /** TikTok LIVE in the browser preview: a fake account that goes live a moment after Connect. */
  private tiktokUsername = '';
  private tiktokEnabled = false;
  private tiktokStatus: TikTokStatus = { state: 'idle', username: '' };
  private tiktokTimers: number[] = [];
  private tiktokLine = 0;
  private simulatedBot = false;
  /** Bot accounts added in the preview (the first one stands in for a saved bot). */
  private mockBots: Array<{ login: string; showOnLeaderboard: boolean }> = [{ login: 'mock_bot', showOnLeaderboard: false }];
  private mainBot = 'mock_bot';
  private botAuth: BotAuthState | undefined;
  private botAuthTimer: ReturnType<typeof setTimeout> | null = null;
  /** How long the pretend Twitch login takes (tests set it to 0). */
  botAuthDelayMs = 2500;
  private dashboardLogin: string | null = null;
  private dashboardEnabled = false;
  /** Developer luck as dev-luck.json would say; the preview can change it. */
  devLuck = { enabled: false, chance: 75 };
  private recentAiMessageIds = new Set<string>();
  private isMockAiGenerating = false;
  private streamTitle = 'Chill Gaming Stream';
  private readonly timers: number[] = [];
  /** Command profiles: the active one is also held in the live lists above, like the real host. */
  private profiles: CommandProfileData[] = [];
  private activeProfileId = '';
  private starterSeeded = false;

  /** The host copy of the stream perks (perks/save). */
  perksJson: string | null = null;

  constructor(options: { twitchConnected?: boolean } = {}) {
    this.counters = this.loadCounters();
    this.autoReplies = this.loadAutoReplies();
    this.sequences = this.loadSequences();
    this.autoReplySettings = this.loadAutoReplySettings();
    this.keybinds = this.loadKeybinds();
    this.chatOverlaySettings = this.loadChatOverlaySettings();
    this.chatOverlays = this.loadChatOverlays();
    this.obsChatSettings = this.loadObsChatSettings();
    this.loadProfiles();
    if (options.twitchConnected !== undefined) {
      this.twitchConnected = options.twitchConnected;
    }
    this.schedule(() => this.emitStatus(), 350);
    this.schedule(() => this.twitchBlip(), 90000);
  }

  /** The requested video the mock "overlay" is playing (set by chat-overlay/show-video). */
  playingVideo: ShowOverlayVideoPayload | null = null;
  /** Every show-video payload, newest last (for the dev preview and tests). */
  readonly shownVideos: ShowOverlayVideoPayload[] = [];

  /** The requested clip the mock clip request source is playing (set by clip-request/show). */
  playingClipRequest: ShowClipRequestPayload | null = null;
  readonly shownClipRequests: ShowClipRequestPayload[] = [];

  /**
   * Made-up clip lookups for the browser preview. Slugs with "Deleted" or "Missing" do not exist, "Long" is 58s,
   * "Mine" is from the streamer's own channel, "Rude" is from the channel rudeguy; anything else is a 24s clip.
   */
  mockClipLookup(slug: string): ClipRequestLookupResponse {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,99}$/.test(slug)) return { ok: false, error: 'BAD_CLIP', clip: null };
    if (/deleted|missing/i.test(slug)) return { ok: false, error: 'NOT_FOUND', clip: null };
    const mine = /mine/i.test(slug);
    const rude = /rude/i.test(slug);
    const hue = [...slug].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='90'><defs><linearGradient id='g' x2='1' y2='1'><stop offset='0' stop-color='hsl(${hue},60%,38%)'/><stop offset='1' stop-color='hsl(${(hue + 70) % 360},70%,22%)'/></linearGradient></defs><rect width='160' height='90' fill='url(#g)'/><circle cx='80' cy='45' r='16' fill='rgba(255,255,255,.25)'/><path d='M74 36 L90 45 L74 54 Z' fill='white'/></svg>`;
    const titles = ['Clutch 1v4 to win the round', 'He did NOT see that coming', 'Chat goes wild after the boss fight', 'The cleanest jump of the year'];
    return {
      ok: true,
      error: null,
      clip: {
        id: slug,
        title: /long/i.test(slug) ? 'Full 58 second highlight reel' : titles[hue % titles.length],
        broadcasterId: mine ? 'mock-broadcaster' : 'mock-other',
        broadcasterName: mine ? 'MockStreamer' : rude ? 'RudeGuy' : 'ProGamer',
        broadcasterLogin: mine ? 'mockstreamer' : rude ? 'rudeguy' : 'progamer',
        isOwnChannel: mine,
        creatorName: 'ClipFan',
        durationSeconds: /long/i.test(slug) ? 58 : 24,
        thumbnailUrl: `data:image/svg+xml,${encodeURIComponent(svg)}`,
        viewCount: 1200,
      },
    };
  }

  /** Pretends the clip request browser source finished the clip it is playing (or `requestId`). */
  simulateClipRequestEnded(requestId?: string, reason: VideoEndReason = 'ended'): void {
    const id = requestId ?? this.playingClipRequest?.requestId;
    if (!id) return;
    if (this.playingClipRequest?.requestId === id) this.playingClipRequest = null;
    this.emitEvent(Events.OverlayClipRequestEnded, { requestId: id, reason });
  }

  /** Pretends the image browser source finished the video it is playing (or `requestId`). */
  simulateVideoEnded(requestId?: string, reason: VideoEndReason = 'ended'): void {
    const id = requestId ?? this.playingVideo?.requestId;
    if (!id) return;
    if (this.playingVideo?.requestId === id) this.playingVideo = null;
    this.emitEvent(Events.OverlayVideoEnded, { requestId: id, reason });
  }

  simulateChat(message: {
    username: string;
    message: string;
    avatarUrl?: string;
    isMod?: boolean;
    isVip?: boolean;
    isSubscriber?: boolean;
    isBroadcaster?: boolean;
  }): void {
    const letter = (message.username[0] || '?').toUpperCase();
    const defaultAvatar = `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><defs><linearGradient id="mock_${letter}" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#10b981"/><stop offset="100%" stop-color="#059669"/></linearGradient></defs><rect width="100" height="100" rx="50" fill="url(#mock_${letter})"/><text x="50" y="54" text-anchor="middle" dominant-baseline="middle" font-family="system-ui, sans-serif" font-weight="700" font-size="44" fill="#ffffff">${letter}</text></svg>`)}`;

    this.emitEvent(Events.TwitchChatMessage, {
      id: crypto.randomUUID(),
      username: message.username,
      userId: `mock-${message.username}`,
      avatarUrl: message.avatarUrl || defaultAvatar,
      userLogin: message.username.toLowerCase(),
      isBroadcaster: message.isBroadcaster ?? message.username === 'streamer',
      isMod: message.isMod ?? false,
      isVip: message.isVip ?? false,
      isSubscriber: message.isSubscriber ?? false,
      message: message.message,
      timestamp: new Date().toISOString(),
    });
  }

  /** A TikTok LIVE line in the browser preview (also callable from the console: __mockHost.simulateTikTokChat()). */
  simulateTikTokChat(line?: Partial<ChatMessage>): void {
    const samples: Array<Partial<ChatMessage>> = [
      { username: 'نورة', userLogin: 'noura.plays', message: 'السلام عليكم من تيك توك' },
      { username: 'Leo', userLogin: 'leo_clips', message: 'watching from TikTok, gg!' },
      { username: 'Sara', userLogin: 'sara.k', message: 'what game is this?' },
      { username: 'خالد', userLogin: 'khaled_99', eventKind: 'gift', eventLabel: 'Rose', eventCount: 5, message: 'sent Rose x5' },
      { username: 'Mia', userLogin: 'mia.moon', message: 'hiii 💜' },
      { username: 'Omar', userLogin: 'omar.fps', eventKind: 'follow', message: 'followed' },
    ];
    const pick = line ?? samples[this.tiktokLine++ % samples.length];
    const name = pick.username ?? 'tiktok_viewer';
    const letter = (name[0] || '?').toUpperCase();
    const avatar = `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="50" fill="#fe2c55"/><text x="50" y="56" text-anchor="middle" dominant-baseline="middle" font-family="system-ui, sans-serif" font-weight="700" font-size="44" fill="#ffffff">${letter}</text></svg>`)}`;
    const now = Date.now();
    this.emitEvent(Events.TikTokChatMessage, {
      id: `tt-mock-${now}-${Math.random().toString(36).slice(2, 7)}`,
      platform: 'tiktok',
      username: name,
      displayName: name,
      userLogin: pick.userLogin ?? name.toLowerCase(),
      userId: `tiktok:${pick.userLogin ?? name}`,
      avatarUrl: pick.avatarUrl ?? avatar,
      isBroadcaster: false,
      isMod: false,
      isVip: false,
      isSubscriber: false,
      message: pick.message ?? '',
      timestamp: new Date(now).toISOString(),
      sentAtMs: now,
      eventKind: pick.eventKind,
      eventCount: pick.eventCount,
      eventLabel: pick.eventLabel,
    } satisfies ChatMessage);
  }

  private setTikTokStatus(status: TikTokStatus): void {
    this.tiktokStatus = status;
    this.emitEvent(Events.TikTokStatusChanged, status);
  }

  private stopTikTok(): void {
    for (const id of this.tiktokTimers) {
      window.clearTimeout(id);
      window.clearInterval(id);
    }
    this.tiktokTimers = [];
  }

  /** Mock rules: "@offline..." stays offline, "@missing..." is not found, anything else goes live after a second. */
  private startTikTok(username: string): void {
    this.stopTikTok();
    this.setTikTokStatus({ state: 'checking', username });
    this.tiktokTimers.push(window.setTimeout(() => {
      if (username.startsWith('missing')) {
        this.setTikTokStatus({ state: 'error', username, error: 'user-not-found', detail: 'no TikTok account with this @username' });
        return;
      }
      if (username.startsWith('offline')) {
        this.setTikTokStatus({ state: 'offline', username, roomId: '7000000000000000000' });
        return;
      }
      this.setTikTokStatus({ state: 'connecting', username, roomId: '7000000000000000001' });
      this.tiktokTimers.push(window.setTimeout(() => {
        this.setTikTokStatus({ state: 'live', username, roomId: '7000000000000000001', since: new Date().toISOString() });
        this.tiktokTimers.push(window.setInterval(() => this.simulateTikTokChat(), 4500));
      }, 700));
    }, 900));
  }

  simulateRedemption(redemption: Partial<ChannelPointsRedemption>): void {
    this.emitEvent(Events.TwitchChannelPointsRedeemed, {
      id: redemption.id || crypto.randomUUID(),
      rewardId: redemption.rewardId || 'mock-reward-hydrate',
      rewardTitle: redemption.rewardTitle || 'Hydrate',
      rewardCost: redemption.rewardCost ?? 250,
      userId: redemption.userId || 'mock-viewer-1',
      userName: redemption.userName || 'viewer',
      userLogin: redemption.userLogin || 'viewer',
      userInput: redemption.userInput,
      redeemedAt: redemption.redeemedAt || new Date().toISOString(),
    });
  }

  onMessage(handler: (message: RpcEnvelope) => void): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  handleEnvelope(message: RpcEnvelope): void {
    if (message.kind !== 'request') return;
    this.schedule(() => this.handleRequest(message), this.latency());
  }

  private obs = { connected: true, autoConnect: true, retrying: true };

  private emit(message: RpcEnvelope): void {
    for (const handler of this.listeners) handler(message);
  }

  private handleRequest(request: RpcEnvelope): void {
    switch (request.channel) {
      case 'window/minimize':
        this.respond(request, undefined);
        break;
      case 'window/maximize-toggle':
        this.isMaximized = !this.isMaximized;
        this.respond(request, { isMaximized: this.isMaximized });
        this.emitEvent(Events.WindowMaximizedChanged, { isMaximized: this.isMaximized });
        break;
      case 'window/close':
        this.respond(request, undefined);
        break;
      case 'window/is-maximized':
        this.respond(request, { isMaximized: this.isMaximized });
        break;
      case 'window/begin-drag':
      case 'window/begin-resize':
        this.respond(request, { ok: true });
        break;
      case 'core/get-status':
        this.respond(request, this.status());
        break;
      case 'counters/get-state':
        this.respond(request, structuredClone(this.counters));
        break;
      case Channels.ProfilesGetState:
        this.respond(request, this.profilesState());
        break;
      case Channels.ProfilesSwitch: {
        const target = this.profiles.find((p) => p.id === (request.payload as { id: string }).id);
        if (!target) { this.respond(request, { ok: false, state: this.profilesState() }); break; }
        this.syncActiveProfile();
        this.makeProfileActive(target);
        this.respond(request, { ok: true, state: this.profilesState() });
        this.emitEvent(Events.ProfilesChanged, this.profilesState());
        break;
      }
      case Channels.ProfilesAdd: {
        const name = this.cleanProfileName((request.payload as { name: string }).name);
        if (!name) { this.respond(request, { ok: false, state: this.profilesState() }); break; }
        this.syncActiveProfile();
        const id = crypto.randomUUID();
        this.profiles.push({ id, name, counters: [], autoReplies: [], sequences: [], keybinds: [] });
        this.persistProfiles();
        this.respond(request, { ok: true, id, state: this.profilesState() });
        break;
      }
      case Channels.ProfilesDuplicate: {
        const payload = request.payload as { id: string; name: string };
        const name = this.cleanProfileName(payload.name);
        this.syncActiveProfile();
        const source = this.profiles.find((p) => p.id === payload.id);
        if (!name || !source) { this.respond(request, { ok: false, state: this.profilesState() }); break; }
        const id = crypto.randomUUID();
        this.profiles.push({ ...structuredClone(source), id, name });
        this.persistProfiles();
        this.respond(request, { ok: true, id, state: this.profilesState() });
        break;
      }
      case Channels.ProfilesRename: {
        const payload = request.payload as { id: string; name: string };
        const name = this.cleanProfileName(payload.name);
        const target = this.profiles.find((p) => p.id === payload.id);
        if (name && target) { target.name = name; this.persistProfiles(); }
        this.respond(request, { ok: Boolean(name && target), state: this.profilesState() });
        break;
      }
      case Channels.ProfilesDelete: {
        const id = (request.payload as { id: string }).id;
        const index = this.profiles.findIndex((p) => p.id === id);
        if (index < 0 || this.profiles.length <= 1) { this.respond(request, { ok: false, state: this.profilesState() }); break; }
        this.syncActiveProfile();
        const wasActive = id === this.activeProfileId;
        this.profiles.splice(index, 1);
        if (wasActive) this.makeProfileActive(this.profiles[Math.min(Math.max(index - 1, 0), this.profiles.length - 1)]);
        else this.persistProfiles();
        this.respond(request, { ok: true, state: this.profilesState() });
        if (wasActive) this.emitEvent(Events.ProfilesChanged, this.profilesState());
        break;
      }
      case Channels.ProfilesSeedStarter: {
        const payload = request.payload as CommandProfileData;
        const name = this.cleanProfileName(payload.name);
        if (this.starterSeeded || !name) { this.respond(request, { ok: false, activated: false, state: this.profilesState() }); break; }
        this.syncActiveProfile();
        const entry: CommandProfileData = { ...structuredClone(payload), id: crypto.randomUUID(), name };
        this.starterSeeded = true;
        const activated = this.profiles.every((p) => !p.counters.length && !p.autoReplies.length && !p.sequences.length && !p.keybinds.length);
        if (activated) {
          this.profiles = [entry];
          this.makeProfileActive(entry);
        } else {
          this.profiles.push(entry);
          this.persistProfiles();
        }
        this.respond(request, { ok: true, activated, state: this.profilesState() });
        if (activated) this.emitEvent(Events.ProfilesChanged, this.profilesState());
        break;
      }
      case 'keybinds/get-state':
        this.respond(request, { bindings: structuredClone(this.keybinds), registrations: this.keybinds.map((binding) => ({ bindingId: binding.id, status: binding.enabled ? 'registered' : 'disabled' })) });
        break;
      case 'keybinds/save': {
        const payload = request.payload as { bindings?: ActionKeybind[] };
        this.keybinds = structuredClone(payload.bindings ?? []);
        try { localStorage.setItem(KEYBIND_STORAGE_KEY, JSON.stringify(this.keybinds)); } catch { void 0; }
        this.respond(request, { bindings: structuredClone(this.keybinds), registrations: this.keybinds.map((binding) => ({ bindingId: binding.id, status: binding.enabled ? 'registered' : 'disabled' })) });
        break;
      }
      case 'counters/set-count': {
        const payload = request.payload as { counterId: string; count: number };
        this.counters = this.counters.map((c) =>
          c.id === payload.counterId ? { ...c, count: Math.max(0, payload.count) } : c,
        );
        this.persist();
        this.respond(request, { ok: true, count: Math.max(0, payload.count) });
        break;
      }
      case 'counters/save': {
        const payload = request.payload as { counter?: Counter };
        if (payload?.counter) {
          this.counters = this.counters.some((c) => c.id === payload.counter!.id)
            ? this.counters.map((c) => (c.id === payload.counter!.id ? payload.counter! : c))
            : [...this.counters, payload.counter!];
          this.persist();
        }
        this.respond(request, { ok: true });
        break;
      }
      case 'counters/delete': {
        const payload = request.payload as { counterId: string };
        this.counters = this.counters.filter((c) => c.id !== payload.counterId);
        this.persist();
        this.respond(request, { ok: true });
        break;
      }
      case 'auto-replies/get-state':
        this.respond(request, structuredClone(this.autoReplies));
        break;
      case 'auto-replies/settings-get':
        this.respond(request, structuredClone(this.autoReplySettings));
        break;
      case 'auto-replies/settings-save':
        this.autoReplySettings = request.payload as AutoReplySettings;
        localStorage.setItem(AUTO_REPLY_SETTINGS_STORAGE_KEY, JSON.stringify(this.autoReplySettings));
        this.respond(request, { ok: true });
        break;
      case 'auto-replies/save': {
        const payload = request.payload as { rule?: AutoReply };
        if (payload?.rule) {
          this.autoReplies = this.autoReplies.some((rule) => rule.id === payload.rule!.id)
            ? this.autoReplies.map((rule) => (rule.id === payload.rule!.id ? payload.rule! : rule))
            : [...this.autoReplies, payload.rule!];
          this.persistAutoReplies();
        }
        this.respond(request, { ok: true });
        break;
      }
      case 'auto-replies/delete': {
        const payload = request.payload as { ruleId: string };
        this.autoReplies = this.autoReplies.filter((rule) => rule.id !== payload.ruleId);
        this.persistAutoReplies();
        this.respond(request, { ok: true });
        break;
      }
      case Channels.SequencesGetState:
        this.respond(request, structuredClone(this.sequences));
        break;
      case Channels.SequencesSave: {
        const payload = request.payload as { sequence?: CommandSequence };
        if (payload?.sequence) {
          const seq = payload.sequence;
          const idx = this.sequences.findIndex((s) => s.id === seq.id);
          if (idx >= 0) this.sequences[idx] = seq;
          else this.sequences.push(seq);
          this.persistSequences();
        }
        this.respond(request, { ok: true });
        break;
      }
      case Channels.SequencesDelete: {
        const payload = request.payload as { sequenceId?: string };
        if (payload?.sequenceId) {
          this.sequences = this.sequences.filter((s) => s.id !== payload.sequenceId);
          this.persistSequences();
        }
        this.respond(request, { ok: true });
        break;
      }
      case Channels.TwitchChannelPointsGetRewards:
        this.respond(request, {
          ok: true,
          rewards: [
            { id: 'mock-reward-hydrate', title: 'Hydrate', cost: 250, prompt: 'Remind the streamer to drink water', userInputRequired: false },
            { id: 'mock-reward-stretch', title: 'Stretch Break', cost: 500, prompt: 'Time to stand up and stretch', userInputRequired: false },
            { id: 'mock-reward-shoutout', title: 'VIP Shoutout', cost: 1000, prompt: 'Shoutout your channel', userInputRequired: true },
          ] as TwitchRewardInfo[],
        });
        break;
      case Channels.TwitchModerationCheckMod: {
        const payload = request.payload as { target?: string };
        const isMod = payload?.target?.toLowerCase().includes('mod') ?? true;
        this.respond(request, { ok: true, isMod });
        break;
      }
      case Channels.TwitchModerationTimeout: {
        this.respond(request, { ok: true });
        break;
      }
      case Channels.TwitchModerationStealVip: {
        const steal = request.payload as { thief?: string; target?: string } | undefined;
        const thief = (steal?.thief ?? '').replace(/^@+/, '').toLowerCase();
        const target = (steal?.target ?? '').replace(/^@+/, '').toLowerCase();
        // Mock: viewers whose name starts with "vip" are VIPs
        if (!thief || !target) this.respond(request, { ok: false, error: 'EMPTY_TARGET' });
        else if (thief === target) this.respond(request, { ok: false, error: 'SAME_USER' });
        else if (!target.startsWith('vip')) this.respond(request, { ok: false, error: 'TARGET_NOT_VIP' });
        else this.respond(request, { ok: true, error: null, thiefLostMod: thief.startsWith('mod') });
        break;
      }
      case Channels.TwitchPinMessage: {
        this.respond(request, { ok: true, error: null });
        break;
      }
      case Channels.PerksLoad: {
        this.respond(request, { json: this.perksJson });
        break;
      }
      case Channels.PerksSave: {
        this.perksJson = (request.payload as { json?: string } | undefined)?.json ?? null;
        this.respond(request, { ok: true, error: null });
        break;
      }
      case Channels.TwitchModerationSmartTimeout: {
        const payload = request.payload as { target?: string; durationSeconds?: number };
        const clean = (payload?.target ?? '').replace(/^[@#!]+/, '');
        this.respond(request, { ok: true, wasMod: true, target: clean });
        break;
      }
      case Channels.TwitchModerationBan:
      case Channels.TwitchModerationUnban:
      case Channels.TwitchModerationMod:
      case Channels.TwitchModerationUnmod:
      case Channels.TwitchModerationVip:
      case Channels.TwitchModerationUnvip:
      case Channels.TwitchModerationClear:
      case Channels.TwitchModerationShoutout: {
        this.respond(request, { ok: true });
        break;
      }
      case 'twitch/get-title':
        this.respond(request, { ok: true, title: this.streamTitle });
        break;
      case 'twitch/update-title': {
        const payload = request.payload as { title?: string };
        if (payload?.title) {
          this.streamTitle = payload.title;
          this.emitEvent(Events.TwitchTitleChanged, { title: payload.title });
        }
        this.respond(request, { ok: true });
        break;
      }
      case Channels.TwitchSearchCategories: {
        const query = ((request.payload as { query?: string })?.query ?? '').trim().toLowerCase();
        const items = query ? MOCK_CATEGORIES.filter((category) => category.name.toLowerCase().includes(query)) : [];
        this.respond(request, { ok: true, items });
        break;
      }
      case Channels.TwitchSetCategory:
        this.respond(request, { ok: true });
        break;
      case Channels.TwitchGetTitleFilePath:
      case 'twitch/get-title-file-path':
        this.respond(request, { path: 'C:\\StreamerHub\\title.txt' });
        break;
      case 'obs/write': {
        const payload = request.payload as { filePath: string; content: string };
        if (!payload.filePath.trim()) {
          this.respond(request, { ok: false, error: 'NO TARGET FILE SET' });
          break;
        }
        this.respond(request, { ok: true });
        break;
      }
      case Channels.DialogSaveFile:
      case 'dialog/save-file': {
        const payload = request.payload as { defaultName?: string } | undefined;
        this.respond(request, {
          path: payload?.defaultName ? `C:\\StreamerHub\\${payload.defaultName}` : 'C:\\StreamerHub\\deaths.txt',
        });
        break;
      }
      case Channels.AudioPlaySound:
      case 'audio/play-sound':
        this.respond(request, { ok: true });
        break;
      case Channels.AudioMuteMic:
      case 'audio/mute-mic':
        this.respond(request, { ok: true });
        break;
      case Channels.ObsWebsocketGetStatus:
      case 'obs/websocket-get-status':
        this.respond(request, {
          connected: this.obs.connected,
          host: '127.0.0.1',
          port: 4455,
          hasPassword: false,
          autoConnect: this.obs.autoConnect,
          waiting: this.obs.retrying && !this.obs.connected,
          // Preview the reasons with localStorage['mock-obs-failure'] = 'wrong_password' | 'server_disabled'
          failure: this.obs.connected ? null : ((localStorage.getItem('mock-obs-failure') as 'wrong_password' | 'server_disabled' | null) ?? 'unreachable'),
        });
        break;
      case Channels.ObsWebsocketConnect:
      case 'obs/websocket-connect':
        this.obs = { ...this.obs, connected: true, retrying: this.obs.autoConnect };
        this.respond(request, { ok: true });
        break;
      case Channels.ObsWebsocketDisconnect:
      case 'obs/websocket-disconnect':
        this.obs = { ...this.obs, connected: false, retrying: false };
        this.respond(request, { ok: true });
        break;
      case Channels.ObsWebsocketSetAutoConnect: {
        const enabled = (request.payload as { enabled: boolean }).enabled;
        this.obs = { ...this.obs, autoConnect: enabled, retrying: enabled };
        this.respond(request, { ok: true });
        break;
      }
      case Channels.ObsWebsocketAutoDetect:
      case 'obs/websocket-auto-detect':
        this.respond(request, {
          found: true,
          host: '127.0.0.1',
          port: 4455,
          password: 'mock_password_123',
          authRequired: true,
          configPath: 'C:\\Users\\Mock\\AppData\\Roaming\\obs-studio\\plugin_config\\obs-websocket\\config.json',
        });
        break;
      case Channels.ObsGetAudioSources:
      case 'obs/get-audio-sources':
        this.respond(request, {
          ok: true,
          sources: [
            { name: 'Mic/Aux', kind: 'wasapi_input_capture', muted: false },
            { name: 'Desktop Audio', kind: 'wasapi_output_capture', muted: false },
            { name: 'Spotify Music', kind: 'wasapi_process_output_capture', muted: false },
            { name: 'Discord', kind: 'wasapi_process_output_capture', muted: false },
          ],
        });
        break;
      case Channels.ObsMuteSource:
      case 'obs/mute-source':
        // Preview the "was already muted" note with localStorage['mock-already-muted'] = '1'
        this.respond(request, { ok: true, alreadyMuted: localStorage.getItem('mock-already-muted') === '1' });
        break;
      case Channels.AudioSpeakTts:
      case 'audio/speak-tts':
        this.respond(request, { ok: true });
        break;
      case Channels.DialogOpenFile:
      case 'dialog/open-file':
        this.respond(request, { path: 'C:\\StreamerHub\\sounds\\alert.mp3' });
        break;
      case 'twitch/authorize':
        this.respond(request, { ok: true });
        break;
      case 'twitch/forget':
        this.respond(request, { ok: true });
        break;
      case 'twitch/bot-authorize': {
        // The preview walks the same steps as the real login: a code to type, then the bot joins
        this.botAuth = { phase: 'waiting', userCode: 'MOCK-2468', verificationUri: 'https://www.twitch.tv/activate', login: '', error: '', detail: '' };
        this.emitStatus();
        if (this.botAuthTimer) clearTimeout(this.botAuthTimer);
        const finish = () => {
          this.botAuthTimer = null;
          let n = this.mockBots.length + 1;
          while (this.mockBots.some((b) => b.login === `mock_bot_${n}`)) n++;
          const login = `mock_bot_${n}`;
          this.mockBots.push({ login, showOnLeaderboard: false });
          if (!this.mockBots.some((b) => b.login === this.mainBot)) this.mainBot = this.mockBots[0].login;
          this.botAuth = { phase: 'added', userCode: '', verificationUri: '', login, error: '', detail: '' };
          this.emitStatus();
        };
        if (this.botAuthDelayMs <= 0) finish();
        else this.botAuthTimer = setTimeout(finish, this.botAuthDelayMs);
        this.respond(request, { ok: true });
        break;
      }
      case Channels.TwitchBotAuthorizeCancel: {
        if (this.botAuthTimer) clearTimeout(this.botAuthTimer);
        this.botAuthTimer = null;
        this.botAuth = undefined;
        this.emitStatus();
        this.respond(request, { ok: true });
        break;
      }
      case Channels.TwitchBotReconnect: {
        const login = (request.payload as { login: string }).login;
        this.respond(request, { ok: this.mockBots.some((b) => b.login === login) });
        break;
      }
      case 'twitch/bot-forget': {
        const login = (request.payload as { login?: string } | undefined)?.login;
        if (!login || login === 'ExampleBot') this.simulatedBot = false;
        if (login) {
          this.mockBots = this.mockBots.filter((b) => b.login !== login);
          if (this.mainBot === login) this.mainBot = this.mockBots[0]?.login ?? '';
        }
        this.emitStatus();
        this.respond(request, { ok: true });
        break;
      }
      case Channels.TikTokGetStatus: {
        this.respond(request, { username: this.tiktokUsername, enabled: this.tiktokEnabled, status: this.tiktokStatus });
        break;
      }
      case Channels.TikTokConnect: {
        const raw = (request.payload as { username?: string } | undefined)?.username ?? '';
        const username = raw.trim().replace(/^.*tiktok\.com\/@/i, '').replace(/^@/, '').replace(/[/?#\s].*$/, '').replace(/[^a-zA-Z0-9_.]/g, '').toLowerCase().slice(0, 24);
        if (!username) {
          this.respond(request, { ok: false, error: 'invalid-username' });
          break;
        }
        this.tiktokUsername = username;
        this.tiktokEnabled = true;
        this.startTikTok(username);
        this.respond(request, { ok: true, username });
        break;
      }
      case Channels.TikTokDisconnect: {
        this.tiktokEnabled = false;
        this.stopTikTok();
        this.setTikTokStatus({ state: 'idle', username: '' });
        this.respond(request, { ok: true });
        break;
      }
      case Channels.TwitchBotSetMain: {
        const login = (request.payload as { login: string }).login;
        const ok = this.mockBots.some((b) => b.login === login);
        if (ok) this.mainBot = login;
        this.emitStatus();
        this.respond(request, { ok });
        break;
      }
      case Channels.TwitchBotSetLeaderboard: {
        const { login, show } = request.payload as { login: string; show: boolean };
        this.mockBots = this.mockBots.map((b) => (b.login === login ? { ...b, showOnLeaderboard: show } : b));
        this.emitStatus();
        this.respond(request, { ok: true });
        break;
      }
      case Channels.TwitchBotSimulate: {
        const payload = request.payload as { enabled?: boolean; login?: string } | undefined;
        this.simulatedBot = payload?.enabled ?? !this.simulatedBot;
        const current = this.loadSettings();
        if (this.simulatedBot) {
          try {
            localStorage.setItem(
              TWITCH_STORAGE_KEY,
              JSON.stringify({
                ...current,
                botAccountEnabled: true,
              }),
            );
          } catch {
            void 0;
          }
        }
        this.emitStatus();
        this.respond(request, {
          ok: true,
          simulated: this.simulatedBot,
          botLogin: this.simulatedBot ? (payload?.login || 'ExampleBot') : '',
        });
        break;
      }
      case Channels.TwitchSendChatMessage: {
        const st = this.status();
        const payload = request.payload as { message?: string; senderRole?: string } | undefined;
        const { role: effectiveSender, login: effectiveLogin } = this.resolveSender(payload?.senderRole, st);
        if (this.twitchConnected && payload?.message) {
          const isBroadcaster = effectiveSender === 'broadcaster';
          const msg: ChatMessage = {
            id: `self-${crypto.randomUUID()}`,
            username: effectiveLogin,
            userId: effectiveLogin.toLowerCase(),
            isBroadcaster,
            isMod: !isBroadcaster,
            isVip: false,
            isSubscriber: isBroadcaster,
            message: payload.message,
            timestamp: new Date().toISOString(),
            color: isBroadcaster ? '#e91916' : '#00ad03',
            isSelf: true,
          };
          this.emitEvent(Events.TwitchChatMessage, msg);
        }
        this.respond(request, {
          ok: this.twitchConnected,
          senderRole: effectiveSender,
          senderLogin: effectiveLogin,
        });
        break;
      }
      case Channels.AutoRepliesGenerate: {
        const payload = request.payload as {
          ruleId?: string;
          message?: ChatMessage;
          send?: boolean;
          overrideInstructions?: string;
          senderRole?: 'bot' | 'broadcaster';
        } | undefined;

        if (!payload?.message || !payload.ruleId) {
          this.respond(request, { ok: false, error: 'BAD PAYLOAD' });
          break;
        }

        const msgId = payload.message.id;
        if (msgId && this.recentAiMessageIds.has(msgId)) {
          this.respond(request, { ok: false, error: 'DUPLICATE MESSAGE ALREADY PROCESSED' });
          break;
        }
        if (msgId) {
          this.recentAiMessageIds.add(msgId);
          if (this.recentAiMessageIds.size > 500) {
            const first = this.recentAiMessageIds.values().next().value;
            if (first) this.recentAiMessageIds.delete(first);
          }
        }

        if (this.isMockAiGenerating) {
          this.respond(request, { ok: false, error: 'AI GENERATION ALREADY IN PROGRESS' });
          break;
        }

        const rule = this.autoReplies.find((r) => r.id === payload.ruleId);
        const st = this.status();
        const shouldSend = payload.send !== false;
        const generatedMessage = `[AI Reply] Response to: ${payload.message.message}`;
        const requestedSender = payload.senderRole ?? (rule?.senderRole && rule.senderRole !== 'default' ? rule.senderRole : undefined);
        const { role: senderRole, login: senderLogin } = this.resolveSender(requestedSender, st);

        if (shouldSend && this.twitchConnected) {
          const isBroadcaster = senderRole === 'broadcaster';
          const outMsg: ChatMessage = {
            id: `self-${crypto.randomUUID()}`,
            username: senderLogin,
            userId: senderLogin.toLowerCase(),
            isBroadcaster,
            isMod: !isBroadcaster,
            isVip: false,
            isSubscriber: isBroadcaster,
            message: generatedMessage,
            timestamp: new Date().toISOString(),
            color: isBroadcaster ? '#e91916' : '#00ad03',
            isSelf: true,
          };
          this.emitEvent(Events.TwitchChatMessage, outMsg);
        }

        this.respond(request, {
          ok: true,
          message: generatedMessage,
          senderRole,
          senderLogin,
        });
        break;
      }
      case 'settings/get-state': {
        const settings = this.loadSettings();
        this.respond(request, {
          twitch: { clientId: settings.clientId, clientSecret: settings.clientSecret },
          language: settings.language,
          botAccountEnabled: settings.botAccountEnabled ?? false,
          preferredChatSender: settings.preferredChatSender ?? 'bot',
          closeToTray: true,
        });
        break;
      }
      case 'settings/save': {
        const payload = request.payload as {
          twitch?: TwitchSettings;
          language?: string;
          botAccountEnabled?: boolean;
          preferredChatSender?: 'bot' | 'broadcaster';
          closeToTray?: boolean;
        };
        if (payload) {
          try {
            const current = this.loadSettings();
            const next: MockSettings = {
              clientId: payload.twitch?.clientId ?? current.clientId,
              clientSecret: payload.twitch?.clientSecret ?? current.clientSecret,
              language: payload.language ?? current.language,
              botAccountEnabled: payload.botAccountEnabled ?? current.botAccountEnabled,
              preferredChatSender: payload.preferredChatSender ?? current.preferredChatSender,
            };
            localStorage.setItem(TWITCH_STORAGE_KEY, JSON.stringify(next));
            this.emitStatus();
          } catch {
            void 0;
          }
        }
        this.respond(request, { ok: true });
        break;
      }
      case Channels.ChatOverlayGetState:
        this.respond(request, structuredClone(this.chatOverlaySettings));
        break;
      case Channels.ChatOverlaySaveSettings:
        this.chatOverlaySettings = request.payload as ChatOverlaySettings;
        localStorage.setItem(CHAT_OVERLAY_SETTINGS_STORAGE_KEY, JSON.stringify(this.chatOverlaySettings));
        const defaultInst = this.chatOverlays.find((o) => o.id === 'default' || o.isMain);
        if (defaultInst) {
          defaultInst.settings = this.chatOverlaySettings;
          localStorage.setItem(CHAT_OVERLAYS_STORAGE_KEY, JSON.stringify(this.chatOverlays));
        }
        this.respond(request, { ok: true });
        break;
      case Channels.ChatOverlaysList:
        this.respond(request, { overlays: structuredClone(this.chatOverlays) });
        break;
      case Channels.ChatOverlaysSave: {
        const payload = request.payload as { overlay?: ChatOverlayInstance };
        if (payload?.overlay) {
          const idx = this.chatOverlays.findIndex((o) => o.id === payload.overlay!.id);
          if (idx >= 0) {
            this.chatOverlays[idx] = payload.overlay;
          } else {
            this.chatOverlays.push(payload.overlay);
          }
          if (payload.overlay.id === 'default' || payload.overlay.isMain) {
            this.chatOverlaySettings = payload.overlay.settings;
            localStorage.setItem(CHAT_OVERLAY_SETTINGS_STORAGE_KEY, JSON.stringify(this.chatOverlaySettings));
          }
          localStorage.setItem(CHAT_OVERLAYS_STORAGE_KEY, JSON.stringify(this.chatOverlays));
          this.respond(request, { ok: true });
        } else {
          this.respond(request, { ok: false, error: 'Invalid payload' });
        }
        break;
      }
      case Channels.ChatOverlaysDelete: {
        const payload = request.payload as { id?: string };
        if (payload?.id && payload.id !== 'default') {
          this.chatOverlays = this.chatOverlays.filter((o) => o.id !== payload.id);
          localStorage.setItem(CHAT_OVERLAYS_STORAGE_KEY, JSON.stringify(this.chatOverlays));
          this.respond(request, { ok: true });
        } else {
          this.respond(request, { ok: false, error: 'Cannot delete main overlay' });
        }
        break;
      }
      case Channels.ChatOverlayGetUrl: {
        const payload = request.payload as { overlayId?: string } | undefined;
        const id = payload?.overlayId;
        const url = !id || id === 'default' ? CHAT_OVERLAY_URL : `${CHAT_OVERLAY_URL}?id=${encodeURIComponent(id)}`;
        this.respond(request, { url, dockUrl: OBS_CHAT_DOCK_URL });
        break;
      }
      case Channels.ChatOverlayReload:
      case 'chat-overlay/reload':
        this.respond(request, { ok: true });
        break;
      case Channels.ChatOverlaySetPreview:
      case 'chat-overlay/set-preview':
        this.respond(request, { ok: true });
        break;
      case Channels.ObsChatGetState:
        this.respond(request, structuredClone(this.obsChatSettings));
        break;
      case Channels.ObsChatSaveSettings:
        this.obsChatSettings = request.payload as ChatOverlaySettings;
        localStorage.setItem(OBS_CHAT_SETTINGS_STORAGE_KEY, JSON.stringify(this.obsChatSettings));
        this.respond(request, { ok: true });
        break;
      case Channels.ObsChatGetUrl:
        this.respond(request, { url: OBS_CHAT_DOCK_URL });
        break;
      case Channels.ObsChatReload:
      case 'obs-chat/reload':
        this.respond(request, { ok: true });
        break;
      case Channels.ObsChatSetPreview:
      case 'obs-chat/set-preview':
        this.respond(request, { ok: true });
        break;
      case Channels.SystemListFonts:
        this.respond(request, { fonts: ['Arial', 'Cairo', 'Inter', 'Segoe UI', 'Times New Roman'] });
        break;
      case 'openrouter/get-state':
        this.respond(request, { configured: false, groqConfigured: false });
        break;
      case 'openrouter/save': {
        const payload = request.payload as { apiKey?: string | null };
        this.respond(request, { ok: true, configured: Boolean(payload?.apiKey?.trim()) });
        break;
      }
      case 'log/append':
        this.respond(request, { ok: true });
        break;
      case Channels.UpdateCheck:
        this.respond(request, {
          currentVersion: '0.3.0',
          latestVersion: '0.3.0',
          updateAvailable: false,
          releaseUrl: 'https://github.com/Zeen1th/streamer-hub/releases/latest',
          downloadUrl: 'https://github.com/Zeen1th/streamer-hub/releases/download/v0.3.0/StreamerHub-Setup-v0.3.0.exe',
          releaseNotes: 'The current release is installed.',
        });
        break;
      case Channels.TwitchCheckAvatar: {
        const payload = request.payload as { username?: string; userId?: string } | undefined;
        const target = (payload?.username || payload?.userId || 'streamer').trim();
        const letter = (target[0] || '?').toUpperCase();
        const avatarSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><defs><linearGradient id="mock_av" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#0284c7"/></linearGradient></defs><rect width="100" height="100" rx="50" fill="url(#mock_av)"/><text x="50" y="54" text-anchor="middle" dominant-baseline="middle" font-family="system-ui, sans-serif" font-weight="700" font-size="44" fill="#ffffff">${letter}</text></svg>`;
        const avatarUrl = `data:image/svg+xml;utf8,${encodeURIComponent(avatarSvg)}`;
        const userId = payload?.userId || 'mock-user-1';
        this.emitEvent(Events.TwitchUserProfile, { userId, avatarUrl });
        this.respond(request, {
          ok: true,
          userId,
          username: target.toLowerCase(),
          displayName: target,
          avatarUrl,
        });
        break;
      }
      case Channels.ChatOverlayTestMessage: {
        const payload = request.payload as Partial<ChatMessage> | undefined;
        if (payload && payload.username) {
          const letter = (payload.username[0] || '?').toUpperCase();
          const defaultAvatar = `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><defs><linearGradient id="mock_t" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#f43f5e"/><stop offset="100%" stop-color="#be123c"/></linearGradient></defs><rect width="100" height="100" rx="50" fill="url(#mock_t)"/><text x="50" y="54" text-anchor="middle" dominant-baseline="middle" font-family="system-ui, sans-serif" font-weight="700" font-size="44" fill="#ffffff">${letter}</text></svg>`)}`;
          this.emitEvent(Events.TwitchChatMessage, {
            id: payload.id || crypto.randomUUID(),
            username: payload.username,
            userId: payload.userId || 'mock-user',
            avatarUrl: payload.avatarUrl || defaultAvatar,
            isBroadcaster: payload.isBroadcaster ?? false,
            isMod: payload.isMod ?? false,
            isVip: payload.isVip ?? false,
            isSubscriber: payload.isSubscriber ?? false,
            message: payload.message || '',
            emotes: payload.emotes || [],
            color: payload.color || '',
            timestamp: payload.timestamp || new Date().toISOString(),
          });
        }
        this.respond(request, { ok: true });
        break;
      }
      case Channels.UpdateInstall:
        this.respond(request, { ok: true });
        break;
      case Channels.VotesGetState:
        this.respond(request, {
          poll: this.activePoll,
          url: 'http://127.0.0.1:49178/vote-overlay.html',
        });
        break;
      case Channels.VotesSave: {
        const payload = request.payload as { poll: PollState } | undefined;
        if (payload?.poll) {
          this.activePoll = payload.poll;
          this.emitEvent(Events.VotesChanged, this.activePoll);
        }
        this.respond(request, { ok: true, poll: this.activePoll });
        break;
      }
      case Channels.VotesReset: {
        const resetOptions = this.activePoll.options.map((o) => ({ ...o, votes: 0 }));
        this.activePoll = {
          ...this.activePoll,
          options: resetOptions,
          totalVotes: 0,
          voters: {},
        };
        this.emitEvent(Events.VotesChanged, this.activePoll);
        this.respond(request, { ok: true, poll: this.activePoll });
        break;
      }
      case Channels.VotesGenerateAi: {
        const payload = request.payload as GenerateAiPollPayload | undefined;
        const topic = payload?.topic || 'Best Games';
        const isAr = payload?.language === 'ar';
        const options: AiPollOptionDto[] = isAr
          ? [
              { label: 'ذا ويتشر 3', imageUrl: 'https://cdn.cloudflare.steamstatic.com/steam/apps/292030/header.jpg' },
              { label: 'إلدن رينغ', imageUrl: 'https://cdn.cloudflare.steamstatic.com/steam/apps/1245620/header.jpg' },
              { label: 'سايبربانك 2077', imageUrl: 'https://cdn.cloudflare.steamstatic.com/steam/apps/1091500/header.jpg' },
              { label: 'ريد ديد ريدمبشن 2', imageUrl: 'https://cdn.cloudflare.steamstatic.com/steam/apps/1174180/header.jpg' },
            ]
          : [
              { label: 'The Witcher 3: Wild Hunt', imageUrl: 'https://cdn.cloudflare.steamstatic.com/steam/apps/292030/header.jpg' },
              { label: 'Elden Ring', imageUrl: 'https://cdn.cloudflare.steamstatic.com/steam/apps/1245620/header.jpg' },
              { label: 'Cyberpunk 2077', imageUrl: 'https://cdn.cloudflare.steamstatic.com/steam/apps/1091500/header.jpg' },
              { label: 'Red Dead Redemption 2', imageUrl: 'https://cdn.cloudflare.steamstatic.com/steam/apps/1174180/header.jpg' },
            ];

        this.respond(request, {
          ok: true,
          title: isAr ? `ما هي أفضل ألعاب: ${topic}؟` : `What is the best: ${topic}?`,
          options: options.slice(0, payload?.optionCount || 4),
        });
        break;
      }
      case Channels.TwitchModerationSmartTimeout:
      case Channels.TwitchModerationTimeout:
      case Channels.TwitchModerationBan:
      case Channels.TwitchModerationUnban:
      case Channels.TwitchModerationMod:
      case Channels.TwitchModerationUnmod:
      case Channels.TwitchModerationVip:
      case Channels.TwitchModerationUnvip:
      case Channels.TwitchModerationClear:
      case Channels.TwitchModerationDeleteMessage:
      case Channels.TwitchModerationShoutout:
        this.respond(request, { ok: true, wasMod: false });
        break;
      case Channels.AlertsGetFfmpegStatus:
        this.respond(request, { available: true, path: 'ffmpeg', version: 'ffmpeg 7.0-mock' });
        break;
      case Channels.AlertsDownloadFfmpeg:
        this.respond(request, { ok: true, status: { available: true, path: 'ffmpeg', version: 'ffmpeg 7.0-mock' } });
        break;
      case Channels.AlertsInspect: {
        const payload = request.payload as { inputPath?: string } | undefined;
        this.respond(request, {
          ok: true,
          info: {
            filePath: payload?.inputPath || 'sample_alert.webm',
            fileSizeBytes: 88595581,
            durationSeconds: 32.0,
            width: 1920,
            height: 1080,
            fps: 30,
            videoCodec: 'vp9',
            audioCodec: 'opus',
            hasAlpha: true,
          },
        });
        break;
      }
      case Channels.AlertsCompress: {
        const payload = request.payload as CompressAlertPayload | undefined;
        const defaultExt = payload?.outputFormat === 'mov' ? '.mov' : '.webm';
        const defaultOut = payload?.outputPath || (payload?.lumaKeyEnabled ? `sample_alert_lumakey${defaultExt}` : `sample_alert_under30mb${defaultExt}`);
        this.schedule(() => {
          this.emitEvent(Events.AlertsProgress, {
            percent: 50,
            fps: 30,
            sizeBytes: 12000000,
            speed: '1.2x',
            currentSeconds: 16,
            totalSeconds: 32,
          });
          this.schedule(() => {
            this.emitEvent(Events.AlertsProgress, {
              percent: 100,
              fps: 30,
              sizeBytes: 24000000,
              speed: '1.2x',
              currentSeconds: 32,
              totalSeconds: 32,
            });
            this.emitEvent(Events.AlertsCompleted, {
              success: true,
              inputPath: payload?.inputPath || 'sample_alert.webm',
              outputPath: defaultOut,
              originalSizeBytes: 88595581,
              compressedSizeBytes: 24761340,
              durationSeconds: 32.0,
            });
          }, 300);
        }, 300);
        this.respond(request, { ok: true });
        break;
      }
      case Channels.AlertsCancel:
        this.respond(request, { ok: true });
        break;
      case Channels.AlertsOpenFolder:
      case Channels.AlertsOpenFile:
        this.respond(request, { ok: true });
        break;
      case Channels.ChatSendInput: {
        const payload = request.payload as { message?: string };
        const text = (payload?.message ?? '').trim();
        if (text.startsWith('/') && !text.startsWith('//')) {
          this.respond(request, { ok: true, handled: true, message: `(mock) ran ${text.split(/\s+/)[0]}` });
        } else {
          this.respond(request, { ok: true, handled: false });
        }
        break;
      }
      case Channels.ChatGetGifts:
        this.respond(request, []);
        break;
      case Channels.ChatGetEmotes: {
        // Tiny inline emotes so the preview can show :emote suggestions and the picker without network access
        const dot = (color: string, glyph: string) =>
          `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='56' height='56'><circle cx='28' cy='28' r='26' fill='${color}'/><text x='28' y='37' font-size='26' text-anchor='middle'>${glyph}</text></svg>`)}`;
        this.respond(request, {
          sevenTv: { KEKW: dot('#f5c542', '😂'), Clap: dot('#4f9cf5', '👏'), peepoHappy: dot('#6cc070', '😊'), Sadge: dot('#8a8fa3', '😢') },
          bttv: { monkaS: dot('#e0644f', '😰') },
        });
        break;
      }
      case Channels.WindowSetZoom:
      case Channels.WindowSetBackdrop:
        this.respond(request, { ok: true });
        break;
      case Channels.SettingsListBackups: {
        const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
        this.respond(request, {
          backups: [
            { name: 'settings.json.bak', kind: 'last', modified: hoursAgo(0.4), counters: 2, replies: 14, sequences: 6, keybinds: 3, bytes: 48_213 },
            { name: 'backups/settings-20261015-120000.json', kind: 'snapshot', modified: hoursAgo(3), counters: 2, replies: 13, sequences: 6, keybinds: 3, bytes: 47_002 },
            { name: 'backups/settings-20261014-210000.json', kind: 'snapshot', modified: hoursAgo(19), counters: 1, replies: 9, sequences: 4, keybinds: 2, bytes: 31_870 },
          ],
        });
        break;
      }
      case Channels.StatsBackupSave: {
        const payload = request.payload as { json?: string; reason?: 'save' | 'reset' };
        const state = readMockStatsBackup();
        if (!payload?.json || payload.json.length > 8 * 1024 * 1024) {
          this.respond(request, { ok: false });
          break;
        }
        const stamp = new Date().toISOString();
        if (payload.reason === 'reset') {
          state.snaps.unshift({ name: `backups/stats-before-reset-${stamp}.json`, kind: 'before-reset', modified: stamp, json: payload.json });
          state.snaps = [...state.snaps.filter((x) => x.kind === 'before-reset').slice(0, 5), ...state.snaps.filter((x) => x.kind !== 'before-reset')];
        } else {
          if (state.main) state.snaps = [{ name: 'stats.json.bak', kind: 'last', modified: stamp, json: state.main }, ...state.snaps.filter((x) => x.kind !== 'last')];
          state.main = payload.json;
          const dayName = `backups/stats-${stamp.slice(0, 10).replace(/-/g, '')}.json`;
          if (countMockUsers(payload.json) > 0) {
            state.snaps = [{ name: dayName, kind: 'daily', modified: stamp, json: payload.json }, ...state.snaps.filter((x) => x.name !== dayName)];
          }
        }
        writeMockStatsBackup(state);
        this.respond(request, { ok: true });
        break;
      }
      case Channels.StatsBackupLoad:
        this.respond(request, { json: readMockStatsBackup().main });
        break;
      case Channels.StatsBackupsList:
        this.respond(request, {
          backups: readMockStatsBackup()
            .snaps.map((x) => ({ name: x.name, kind: x.kind, modified: x.modified, users: countMockUsers(x.json), bytes: x.json.length }))
            .sort((a, b) => b.modified.localeCompare(a.modified)),
        });
        break;
      case Channels.StatsBackupRestore: {
        const name = (request.payload as { name?: string })?.name;
        const found = readMockStatsBackup().snaps.find((x) => x.name === name);
        this.respond(request, { ok: !!found, json: found?.json ?? null, error: found ? undefined : 'BACKUP NOT FOUND' });
        break;
      }
      case Channels.SettingsRestoreBackup:
      case Channels.SettingsResetAll:
        this.respond(request, { ok: true, restarting: false });
        break;
      case Channels.SettingsExportShare:
        this.respond(request, { ok: true, path: 'streamerhub-share.json', counters: 2, replies: 14, sequences: 6, overlays: 1 });
        break;
      case Channels.SettingsImportShareChoose:
        this.respond(request, { ok: true, fileName: 'streamerhub-share.json', appVersion: '0.4.25', counters: 2, replies: 14, sequences: 6, overlays: 1 });
        break;
      case Channels.SettingsImportShareApply:
        this.respond(request, { ok: true, restarting: false, counters: 2, replies: 14, sequences: 6, overlays: 1, skipped: 0, clashes: [] });
        break;
      case Channels.AlertsGetTempSettings:
        this.respond(request, {
          keepTempFiles: this.alertTemp.keepTempFiles,
          directory: this.alertTemp.directory,
          effectiveDirectory: this.alertTemp.directory ?? 'C:\\StreamerHub\\TempAlerts',
        });
        break;
      case Channels.AlertsSetTempSettings: {
        const payload = request.payload as { keepTempFiles: boolean; directory?: string | null };
        this.alertTemp = { keepTempFiles: !!payload.keepTempFiles, directory: payload.directory?.trim() || null };
        this.respond(request, {
          ok: true,
          keepTempFiles: this.alertTemp.keepTempFiles,
          directory: this.alertTemp.directory,
          effectiveDirectory: this.alertTemp.directory ?? 'C:\\StreamerHub\\TempAlerts',
        });
        break;
      }
      case Channels.AlertsDiscardTemp:
        this.respond(request, { ok: true, deleted: !this.alertTemp.keepTempFiles });
        break;
      case Channels.DialogPickFolder:
        this.respond(request, { path: 'C:\\StreamerHub\\Temp' });
        break;
      case Channels.DevLuckGet:
        this.respond(request, { ...this.devLuck });
        break;
      case Channels.PanelGetStatus:
        this.respond(request, { hasCode: false, paired: false, channelId: null, matches: null, lastPublishAt: null, lastError: null });
        break;
      case Channels.PanelCreateCode:
        this.respond(request, { ok: true, code: 'ABCD2345JK' });
        break;
      case Channels.PanelPublish:
        this.respond(request, { ok: true, channelId: 'mock-channel' });
        break;
      case Channels.PanelDisconnect:
        this.respond(request, { ok: true });
        break;
      case Channels.DialogPickTextFile:
        this.respond(request, { path: 'C:\\StreamerHub\\questions.txt' });
        break;
      case Channels.TwitchDashboardGetState:
        this.respond(request, this.dashboardState());
        break;
      case Channels.TwitchDashboardLogin:
        // The real host opens a Twitch login window; the mock pretends the streamer logged in
        this.dashboardLogin = 'mock_channel';
        this.respond(request, { ok: true });
        break;
      case Channels.TwitchDashboardLogout:
        this.dashboardLogin = null;
        this.respond(request, this.dashboardState());
        break;
      case Channels.TwitchDashboardSetEnabled:
        this.dashboardEnabled = Boolean((request.payload as { enabled?: boolean } | undefined)?.enabled);
        this.respond(request, this.dashboardState());
        break;
      case Channels.TwitchDashboardOpenRoles:
        this.respond(request, { ok: true });
        break;
      case Channels.TwitchDashboardRetryLead: {
        const login = (request.payload as { login?: string } | undefined)?.login ?? '';
        const ok = this.dashboardLogin === 'mock_channel';
        if (ok) this.emitEvent(Events.TwitchLeadModRestored, { login });
        this.respond(request, ok ? { ok: true } : { ok: false, error: 'not-logged-in' });
        break;
      }
      case Channels.FilesReadLines:
        this.respond(request, { ok: true, lines: ['What game should I play next?', 'وش أفضل لعبة لعبتها هالسنة؟', 'Pineapple on pizza: yes or no?'] });
        break;
      case Channels.AlertsSaveDroppedFile: {
        const payload = request.payload as { fileName?: string; fileBase64?: string } | undefined;
        this.respond(request, {
          ok: true,
          filePath: payload?.fileName ? `mock_uploads/${payload.fileName}` : 'mock_uploads/dropped_alert.webm',
        });
        break;
      }
      case Channels.ChatOverlayShowImage: {
        const _payload = request.payload as ShowOverlayImagePayload | undefined;
        this.respond(request, { ok: true, payload: _payload });
        break;
      }
      case Channels.TwitchGetStreamStatus:
        this.respond(request, { ok: true, live: true, startedAt: new Date(Date.now() - 95 * 60_000).toISOString() });
        break;
      case Channels.TwitchCreateClip: {
        const id = `MockClip${Date.now().toString(36)}`;
        this.respond(request, { ok: true, id, url: `https://clips.twitch.tv/${id}`, title: 'Mock clip' });
        break;
      }
      case Channels.ChatOverlayShowClip: {
        const clip = request.payload as ShowOverlayClipRequest | undefined;
        this.respond(request, {
          ok: true,
          durationSeconds: Math.min(clip?.maxSeconds ?? 30, 12),
          title: `Mock clip from ${clip?.channel ?? 'channel'}`,
        });
        break;
      }
      case Channels.ChatOverlayHideImage: {
        this.respond(request, { ok: true });
        break;
      }
      case Channels.ChatOverlayShowVideo: {
        const video = request.payload as ShowOverlayVideoPayload | undefined;
        if (!video?.requestId || !/^[A-Za-z0-9_-]{11}$/.test(video.videoId ?? '')) {
          this.respond(request, { ok: false, error: 'BAD_VIDEO' });
          break;
        }
        this.playingVideo = video;
        this.shownVideos.push(video);
        this.respond(request, { ok: true, error: null });
        break;
      }
      case Channels.ChatOverlayStopVideo: {
        const stop = request.payload as { requestId?: string } | undefined;
        if (!stop?.requestId || this.playingVideo?.requestId === stop.requestId) this.playingVideo = null;
        this.respond(request, { ok: true });
        break;
      }
      case Channels.ClipRequestLookup: {
        const lookup = request.payload as { slug?: string } | undefined;
        this.respond(request, this.mockClipLookup(lookup?.slug ?? ''));
        break;
      }
      case Channels.ClipRequestShow: {
        const show = request.payload as ShowClipRequestPayload | undefined;
        if (!show?.requestId || !show.clipId) {
          this.respond(request, { ok: false, error: 'BAD_CLIP' });
          break;
        }
        this.playingClipRequest = show;
        this.shownClipRequests.push(show);
        this.respond(request, { ok: true, error: null });
        break;
      }
      case Channels.ClipRequestStop: {
        const stop = request.payload as { requestId?: string } | undefined;
        if (!stop?.requestId || this.playingClipRequest?.requestId === stop.requestId) this.playingClipRequest = null;
        this.respond(request, { ok: true });
        break;
      }
      case Channels.VideoGetInfo: {
        const info = request.payload as { videoId?: string } | undefined;
        const id = info?.videoId ?? '';
        if (!/^[A-Za-z0-9_-]{11}$/.test(id)) {
          this.respond(request, { ok: false, title: null, author: null, error: 'BAD_VIDEO' });
          break;
        }
        this.respond(request, { ok: true, title: `Mock video ${id}`, author: 'Mock channel', error: null });
        break;
      }
      case Channels.ChatOverlayGetImageUrl: {
        this.respond(request, { url: 'http://127.0.0.1:49178/image-overlay.html' });
        break;
      }
      case Channels.AiGenerateTrivia: {
        const payload = request.payload as GenerateGamingQuestionPayload | undefined;
        const isAr = payload?.language === 'ar';
        this.respond(request, {
          ok: true,
          question: isAr ? 'من هو بطل سلسلة ألعاب God of War؟' : 'Who is the main protagonist of God of War?',
          answer: isAr ? 'كريتوس' : 'Kratos',
          acceptableAnswers: isAr ? ['كريتوس', 'kratos'] : ['kratos', 'كريتوس'],
        });
        break;
      }
      default:
        this.respond(request, undefined, `UNKNOWN CHANNEL: ${request.channel}`);
    }
  }

  private respond(request: RpcEnvelope, payload: unknown, error?: string): void {
    this.emit({
      v: PROTOCOL_VERSION,
      id: request.id,
      kind: 'response',
      channel: request.channel,
      payload,
      error,
    });
  }

  private emitEvent(channel: string, payload: unknown): void {
    this.emit({ v: PROTOCOL_VERSION, id: crypto.randomUUID(), kind: 'event', channel, payload });
  }

  /** The account a send goes out as: one bot by login, the Main bot, then the streamer. */
  private resolveSender(requested: string | undefined, st: ConnectionStatus): { role: 'bot' | 'broadcaster'; login: string } {
    const role = requested === 'bot' || requested === 'broadcaster' || requested?.startsWith('bot:') ? requested : st.activeChatSender;
    if (role !== 'broadcaster' && st.botConnected) {
      const wanted = role?.startsWith('bot:') ? role.slice(4) : null;
      const pick = (st.bots ?? []).find((b) => b.connected && b.login === wanted) ?? (st.bots ?? []).find((b) => b.connected && b.isMain) ?? (st.bots ?? []).find((b) => b.connected);
      if (pick) return { role: 'bot', login: pick.login };
    }
    return { role: 'broadcaster', login: st.twitchChannel || 'Streamer' };
  }

  private status(): ConnectionStatus {
    const settings = this.loadSettings();
    const botEnabled = settings.botAccountEnabled ?? false;
    const bots: BotAccountStatus[] = botEnabled
      ? this.mockBots.map((b) => ({ login: b.login, connected: this.twitchConnected, isMain: b.login === this.mainBot, showOnLeaderboard: b.showOnLeaderboard }))
      : [];
    bots.sort((a, b) => Number(b.isMain) - Number(a.isMain));
    // The example bot stands in front while it is on, as the preview always did
    if (this.simulatedBot) {
      bots.forEach((b) => { b.isMain = false; });
      bots.unshift({ login: 'ExampleBot', connected: true, isMain: true, showOnLeaderboard: false, simulated: true });
    }
    const botConnected = bots.some((b) => b.connected);
    const botLogin = bots.find((b) => b.isMain)?.login ?? '';
    const preferredSender = settings.preferredChatSender ?? 'bot';
    const activeSender = preferredSender === 'bot' && botConnected ? 'bot' : 'broadcaster';
    return {
      coreConnected: true,
      coreVersion: '1.0.0-mock',
      twitchConnected: this.twitchConnected,
      twitchChannel: this.twitchConnected ? 'mock_channel' : '',
      authRequired: false,
      botAccountEnabled: botEnabled || this.simulatedBot,
      botConnected,
      botLogin,
      bots,
      botAuth: this.botAuth,
      preferredChatSender: preferredSender,
      activeChatSender: activeSender,
      activeChatSenderLogin: activeSender === 'bot' ? (botLogin || 'ExampleBot') : (this.twitchConnected ? 'mock_channel' : 'Streamer'),
    };
  }

  private loadChatOverlaySettings(): ChatOverlaySettings {
    try {
      const raw = localStorage.getItem(CHAT_OVERLAY_SETTINGS_STORAGE_KEY);
      if (raw) return JSON.parse(raw) as ChatOverlaySettings;
    } catch {
      void 0;
    }
    return { ...DEFAULT_CHAT_OVERLAY_SETTINGS };
  }

  private loadChatOverlays(): ChatOverlayInstance[] {
    try {
      const raw = localStorage.getItem(CHAT_OVERLAYS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      void 0;
    }
    return [
      {
        id: 'default',
        name: 'Main Overlay',
        isMain: true,
        settings: this.chatOverlaySettings,
      },
    ];
  }

  private loadObsChatSettings(): ChatOverlaySettings {
    try {
      const raw = localStorage.getItem(OBS_CHAT_SETTINGS_STORAGE_KEY);
      if (raw) return JSON.parse(raw) as ChatOverlaySettings;
    } catch {
      void 0;
    }
    return { ...DEFAULT_CHAT_OVERLAY_SETTINGS };
  }

  private loadKeybinds(): ActionKeybind[] {
    try {
      const raw = localStorage.getItem(KEYBIND_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as ActionKeybind[]) : [];
    } catch {
      return [];
    }
  }

  private loadAutoReplies(): AutoReply[] {
    try {
      const raw = localStorage.getItem(AUTO_REPLY_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as AutoReply[]) : [];
    } catch {
      return [];
    }
  }

  private persistAutoReplies(): void {
    try {
      localStorage.setItem(AUTO_REPLY_STORAGE_KEY, JSON.stringify(this.autoReplies));
    } catch {
      void 0;
    }
  }

  private loadSequences(): CommandSequence[] {
    try {
      const raw = localStorage.getItem(SEQUENCES_STORAGE_KEY);
      if (raw) return JSON.parse(raw) as CommandSequence[];
    } catch {
      return [];
    }
    return [
      {
        id: 'seq-default-hydrate',
        enabled: true,
        name: 'Hydrate Stack',
        triggerType: 'both',
        rewardTitle: 'Hydrate',
        rewardId: 'mock-reward-hydrate',
        chatTrigger: '!hydrate',
        cooldownSeconds: 15,
        steps: [
          {
            id: 'step-1',
            type: 'chat',
            chatMessage: '🥤 Hydrate alert! Drink some water, {username}!',
          },
          {
            id: 'step-2',
            type: 'wait',
            waitDuration: 3,
            waitUnit: 'seconds',
          },
          {
            id: 'step-3',
            type: 'chat',
            chatMessage: '💧 Refreshed! Thanks {username} for the reminder!',
          },
        ],
      },
    ];
  }

  private cleanProfileName(name: string | undefined): string | null {
    const clean = (name ?? '').trim().split(/\s+/).filter(Boolean).join(' ').slice(0, 40).trim();
    return clean || null;
  }

  private dashboardState(): TwitchDashboardState {
    return { enabled: this.dashboardEnabled, login: this.dashboardLogin, channel: 'mock_channel', matchesChannel: this.dashboardLogin === 'mock_channel' };
  }

  private profilesState(): ProfilesState {
    this.syncActiveProfile();
    return {
      profiles: this.profiles.map((p) => ({ id: p.id ?? '', name: p.name, counters: p.counters.length, replies: p.autoReplies.length, sequences: p.sequences.length, keybinds: p.keybinds.length })),
      activeId: this.activeProfileId,
      starterSeeded: this.starterSeeded,
    };
  }

  /** The live lists are what edits go to: write them back into the entry of the active profile. */
  private syncActiveProfile(): void {
    const active = this.profiles.find((p) => p.id === this.activeProfileId);
    if (!active) return;
    active.counters = structuredClone(this.counters);
    active.autoReplies = structuredClone(this.autoReplies);
    active.sequences = structuredClone(this.sequences);
    active.keybinds = structuredClone(this.keybinds);
  }

  private makeProfileActive(profile: CommandProfileData): void {
    this.activeProfileId = profile.id ?? '';
    this.counters = structuredClone(profile.counters);
    this.autoReplies = structuredClone(profile.autoReplies);
    this.sequences = structuredClone(profile.sequences);
    this.keybinds = structuredClone(profile.keybinds);
    this.persist();
    this.persistAutoReplies();
    this.persistSequences();
    try { localStorage.setItem(KEYBIND_STORAGE_KEY, JSON.stringify(this.keybinds)); } catch { void 0; }
    this.persistProfiles();
  }

  private persistProfiles(): void {
    try {
      this.syncActiveProfile();
      localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify({ profiles: this.profiles, activeId: this.activeProfileId, starterSeeded: this.starterSeeded }));
    } catch {
      void 0;
    }
  }

  private loadProfiles(): void {
    try {
      const raw = localStorage.getItem(PROFILES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { profiles?: CommandProfileData[]; activeId?: string; starterSeeded?: boolean };
        if (parsed.profiles?.length) {
          this.profiles = parsed.profiles;
          this.activeProfileId = parsed.profiles.some((p) => p.id === parsed.activeId) ? parsed.activeId! : parsed.profiles[0].id!;
          this.starterSeeded = Boolean(parsed.starterSeeded);
          // The live lists win for the active profile (they are saved on every edit)
          this.syncActiveProfile();
          return;
        }
      }
    } catch {
      void 0;
    }
    // First start (or older storage): the commands that exist become the first profile
    const id = crypto.randomUUID();
    this.profiles = [{ id, name: 'My commands', counters: structuredClone(this.counters), autoReplies: structuredClone(this.autoReplies), sequences: structuredClone(this.sequences), keybinds: structuredClone(this.keybinds) }];
    this.activeProfileId = id;
    this.persistProfiles();
  }

  private persistSequences(): void {
    try {
      localStorage.setItem(SEQUENCES_STORAGE_KEY, JSON.stringify(this.sequences));
    } catch {
      void 0;
    }
  }

  private emitStatus(): void {
    this.emitEvent(Events.CoreStatusChanged, this.status());
  }

  private twitchBlip(): void {
    this.twitchConnected = false;
    this.emitStatus();
    this.schedule(() => {
      this.twitchConnected = true;
      this.emitStatus();
    }, 5000);
    this.schedule(() => this.twitchBlip(), 90000);
  }

  private loadCounters(): Counter[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw) as Counter[];
    } catch {
      void 0;
    }
    const migrated = migrateLegacyCounters();
    if (migrated) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        void 0;
      }
      return migrated;
    }
    return [];
  }

  private persist(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.counters));
    } catch {
      void 0;
    }
  }

  private loadSettings(): MockSettings {
    try {
      const raw = localStorage.getItem(TWITCH_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<MockSettings>;
        return {
          clientId: parsed.clientId ?? '',
          clientSecret: parsed.clientSecret ?? '',
          language: parsed.language ?? '',
          botAccountEnabled: parsed.botAccountEnabled ?? false,
          preferredChatSender: parsed.preferredChatSender ?? 'bot',
        };
      }
    } catch {
      void 0;
    }
    const legacy = this.loadLegacyTwitch();
    return {
      clientId: legacy.clientId,
      clientSecret: legacy.clientSecret,
      language: '',
      botAccountEnabled: false,
      preferredChatSender: 'bot',
    };
  }

  private loadAutoReplySettings(): AutoReplySettings {
    try {
      const raw = localStorage.getItem(AUTO_REPLY_SETTINGS_STORAGE_KEY);
      if (raw) return { globalAiCooldownSeconds: 0, globalAiUserCooldownSeconds: 60, ...JSON.parse(raw) };
    } catch {
      void 0;
    }
    return { globalAiCooldownSeconds: 0, globalAiUserCooldownSeconds: 60 };
  }

  private loadLegacyTwitch(): TwitchSettings {
    try {
      const raw = localStorage.getItem('streamer-hub-mock-twitch');
      if (raw) return JSON.parse(raw) as TwitchSettings;
    } catch {
      void 0;
    }
    return { clientId: '', clientSecret: '' };
  }

  private latency(): number {
    return 25 + Math.random() * 60;
  }

  private schedule(fn: () => void, ms: number): void {
    this.timers.push(window.setTimeout(fn, ms));
  }
}

export class MockTransport implements Transport {
  constructor(private readonly host: MockHost) {}

  postMessage(message: RpcEnvelope): void {
    this.host.handleEnvelope(message);
  }

  onMessage(handler: (message: RpcEnvelope) => void): () => void {
    return this.host.onMessage(handler);
  }
}
