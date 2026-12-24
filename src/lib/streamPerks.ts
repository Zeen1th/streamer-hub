// Stream perks: the first chatter of each stream (pinned in Twitch chat, shielded for that stream) and VIPs bought with
// channel points that last a number of streams. A stream is known by its start time, so a restart of the app in the
// middle of a stream keeps the same first chatter and the same count. The first chatter follows OBS or Twitch, whichever
// notices the start first; VIP streams are counted by Twitch's started_at only, so an OBS test never uses one up.
// Pure and unit tested; perksStore.ts persists it (page storage and a host copy) and talks to Twitch.

import { sameStream } from './liveTracker.ts';

export interface TimedVip {
  /** Lowercase login. */
  login: string;
  displayName: string;
  /** How many streams the VIP lasts. */
  streams: number;
  /** Start times of the streams already counted (at most `streams`). */
  counted: number[];
  grantedAt: number;
}

export interface FirstChatter {
  /** The stream it belongs to. */
  streamStartedAt: number;
  login: string;
  displayName: string;
  messageId?: string;
  at: number;
}

export interface FirstChatterSettings {
  enabled: boolean;
  /** Pin their first message at the top of Twitch chat until the stream ends. */
  pin: boolean;
  /** Timeout / ban / duel steps skip them until the stream ends. */
  shield: boolean;
}

export interface PerksState {
  updatedAt: number;
  firstChatter: FirstChatter | null;
  timedVips: TimedVip[];
  settings: FirstChatterSettings;
}

export const DEFAULT_FIRST_CHATTER_SETTINGS: FirstChatterSettings = { enabled: false, pin: true, shield: true };
export const MAX_VIP_STREAMS = 50;

export function emptyPerks(now = 0): PerksState {
  return { updatedAt: now, firstChatter: null, timedVips: [], settings: { ...DEFAULT_FIRST_CHATTER_SETTINGS } };
}

export const loginKey = (raw: unknown): string => (typeof raw === 'string' ? raw.trim().replace(/^@+/, '').toLowerCase() : '');

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Cleans a stored perks object (page storage or the host copy). */
export function normalizePerks(raw: unknown): PerksState {
  const out = emptyPerks();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  out.updatedAt = num(r.updatedAt) ?? 0;

  const s = (r.settings ?? {}) as Record<string, unknown>;
  out.settings = {
    enabled: typeof s.enabled === 'boolean' ? s.enabled : DEFAULT_FIRST_CHATTER_SETTINGS.enabled,
    pin: typeof s.pin === 'boolean' ? s.pin : DEFAULT_FIRST_CHATTER_SETTINGS.pin,
    shield: typeof s.shield === 'boolean' ? s.shield : DEFAULT_FIRST_CHATTER_SETTINGS.shield,
  };

  const f = r.firstChatter as Record<string, unknown> | null | undefined;
  const fLogin = loginKey(f?.login);
  const fStream = num(f?.streamStartedAt);
  if (f && fLogin && fStream !== null) {
    out.firstChatter = {
      streamStartedAt: fStream,
      login: fLogin,
      displayName: typeof f.displayName === 'string' && f.displayName.trim() ? f.displayName.trim() : fLogin,
      messageId: typeof f.messageId === 'string' ? f.messageId : undefined,
      at: num(f.at) ?? 0,
    };
  }

  if (Array.isArray(r.timedVips)) {
    const seen = new Set<string>();
    for (const entry of r.timedVips) {
      if (!entry || typeof entry !== 'object') continue;
      const v = entry as Record<string, unknown>;
      const login = loginKey(v.login);
      const streams = num(v.streams);
      if (!login || seen.has(login) || streams === null || streams < 1) continue;
      seen.add(login);
      const total = Math.min(MAX_VIP_STREAMS, Math.floor(streams));
      const counted = Array.isArray(v.counted) ? [...new Set(v.counted.filter((c): c is number => num(c) !== null))].slice(0, total) : [];
      out.timedVips.push({
        login,
        displayName: typeof v.displayName === 'string' && v.displayName.trim() ? v.displayName.trim() : login,
        streams: total,
        counted,
        grantedAt: num(v.grantedAt) ?? 0,
      });
    }
  }
  return out;
}

/** Of the page copy and the host copy, the one saved last wins (the host copy fills in when page storage was lost). */
export function pickNewerPerks(local: PerksState, host: PerksState | null): PerksState {
  if (!host) return local;
  return host.updatedAt > local.updatedAt ? host : local;
}

/**
 * Records a VIP that lasts `streams` streams. Bought during a live stream, that stream is the first one; bought while
 * offline, the next stream is. Buying again restarts the count.
 */
export function grantTimedVip(
  state: PerksState,
  login: string,
  displayName: string,
  streams: number,
  liveStream: number | null,
  now: number,
): PerksState {
  const key = loginKey(login);
  const total = Math.min(MAX_VIP_STREAMS, Math.max(1, Math.floor(streams)));
  if (!key) return state;
  const record: TimedVip = {
    login: key,
    displayName: displayName.trim().replace(/^@+/, '') || key,
    streams: total,
    counted: liveStream !== null ? [liveStream] : [],
    grantedAt: now,
  };
  return { ...state, updatedAt: now, timedVips: [...state.timedVips.filter((v) => v.login !== key), record] };
}

/** A viewer changed their Twitch name: the first chatter spot and their timed VIP follow them. */
export function renameInPerks(state: PerksState, from: string, to: string, displayName: string, now: number): PerksState {
  const [old, login] = [loginKey(from), loginKey(to)];
  const first = state.firstChatter?.login === old;
  if (!old || !login || old === login || (!first && !state.timedVips.some((v) => v.login === old))) return state;
  const renamed = { login, displayName: displayName.trim() || login };
  return {
    ...state,
    updatedAt: now,
    firstChatter: first ? { ...state.firstChatter!, ...renamed } : state.firstChatter,
    timedVips: state.timedVips.filter((v) => v.login !== login || !state.timedVips.some((o) => o.login === old)).map((v) => (v.login === old ? { ...v, ...renamed } : v)),
  };
}

export function dropTimedVip(state: PerksState, login: string, now: number): PerksState {
  const key = loginKey(login);
  if (!state.timedVips.some((v) => v.login === key)) return state;
  return { ...state, updatedAt: now, timedVips: state.timedVips.filter((v) => v.login !== key) };
}

/** A live stream was seen: every timed VIP still under its limit counts it (once). */
export function noteLiveStream(state: PerksState, stream: number, now: number): PerksState {
  let changed = false;
  const timedVips = state.timedVips.map((v) => {
    if (v.counted.includes(stream) || v.counted.length >= v.streams) return v;
    changed = true;
    return { ...v, counted: [...v.counted, stream] };
  });
  return changed ? { ...state, updatedAt: now, timedVips } : state;
}

/**
 * VIPs whose last stream is over. `liveStream` is the stream on now, or null when the channel is offline. A VIP whose
 * count is full is done once the channel is offline, or when a stream it did not count is on (the app was closed when
 * their last stream ended).
 */
export function expiredVips(state: PerksState, liveStream: number | null): TimedVip[] {
  return state.timedVips.filter((v) => v.counted.length >= v.streams && (liveStream === null || !v.counted.includes(liveStream)));
}

/** Streams left including the current one, for the Settings list. */
export function streamsLeft(vip: TimedVip, liveStream: number | null): number {
  const countedNow = liveStream !== null && vip.counted.includes(liveStream);
  return Math.max(0, vip.streams - vip.counted.length + (countedNow ? 1 : 0));
}

export interface ChatLineForPerks {
  id?: string;
  userLogin?: string;
  username: string;
  displayName?: string;
  isBroadcaster?: boolean;
  isSelf?: boolean;
}

/**
 * The first chatter of the live stream, if this message makes someone that. Only while live and switched on; the
 * streamer, the app's own messages and accounts in `ignore` (the app's bot, known bots) never count.
 */
export function firstChatterFrom(
  state: PerksState,
  message: ChatLineForPerks,
  liveStream: number | null,
  now: number,
  ignore: (login: string) => boolean = () => false,
): FirstChatter | null {
  if (!state.settings.enabled || liveStream === null) return null;
  if (sameStream(state.firstChatter?.streamStartedAt, liveStream)) return null;
  if (message.isSelf || message.isBroadcaster || message.id?.startsWith('self-')) return null;
  const login = loginKey(message.userLogin || message.username);
  if (!login || ignore(login)) return null;
  return {
    streamStartedAt: liveStream,
    login,
    displayName: (message.displayName || message.username || login).trim(),
    messageId: message.id,
    at: now,
  };
}

/** Is this viewer shielded as the first chatter of the stream that is on now? */
export function isFirstChatterShielded(state: PerksState, login: string, liveStream: number | null): boolean {
  const f = state.firstChatter;
  return (
    state.settings.enabled &&
    state.settings.shield &&
    liveStream !== null &&
    !!f &&
    sameStream(f.streamStartedAt, liveStream) &&
    f.login === loginKey(login)
  );
}
