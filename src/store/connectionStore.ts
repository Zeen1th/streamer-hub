import { create } from 'zustand';
import type { BotAccountStatus, BotAuthState, ChatSenderRole, ConnectionStatus } from '../rpc/contracts';

const IDLE_BOT_AUTH: BotAuthState = { phase: 'idle', userCode: '', verificationUri: '', login: '', error: '', detail: '' };

interface ConnectionState {
  coreConnected: boolean;
  twitchConnected: boolean;
  coreVersion: string | null;
  twitchChannel: string | null;
  authRequired: boolean;
  botAccountEnabled: boolean;
  botConnected: boolean;
  botLogin: string | null;
  /** Every bot account added in the app, Main first. */
  bots: BotAccountStatus[];
  /** Logins of the app's bots that are kept off the leaderboard and the chatter count (same array until it changes). */
  hiddenBots: string[];
  /** Where adding a bot stands. */
  botAuth: BotAuthState;
  preferredChatSender: ChatSenderRole;
  activeChatSender: ChatSenderRole;
  activeChatSenderLogin: string | null;
  statusReceived: boolean;
  isMaximized: boolean;
  broadcasterAvatarUrl: string | null;
  broadcasterDisplayName: string | null;
  setStatus(status: ConnectionStatus): void;
  setCoreConnected(connected: boolean): void;
  setMaximized(value: boolean): void;
  setBroadcasterProfile(avatarUrl: string | null, displayName: string | null): void;
}

function hiddenBotsOf(bots: BotAccountStatus[]): string[] {
  return bots.filter((b) => !b.showOnLeaderboard).map((b) => b.login.toLowerCase());
}

/** Keeps the old array when nothing changed, so screens that depend on it do not redo their work on every status. */
function sameList(prev: string[], next: string[]): string[] {
  return prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next;
}

export const useConnectionStore = create<ConnectionState>((set) => ({
  coreConnected: false,
  twitchConnected: false,
  coreVersion: null,
  twitchChannel: null,
  authRequired: false,
  botAccountEnabled: false,
  botConnected: false,
  botLogin: null,
  bots: [],
  hiddenBots: [],
  botAuth: IDLE_BOT_AUTH,
  preferredChatSender: 'bot',
  activeChatSender: 'broadcaster',
  activeChatSenderLogin: null,
  statusReceived: false,
  isMaximized: false,
  broadcasterAvatarUrl: null,
  broadcasterDisplayName: null,
  setStatus: (status) =>
    set((prev) => ({
      coreConnected: status.coreConnected,
      twitchConnected: status.twitchConnected,
      coreVersion: status.coreVersion,
      twitchChannel: status.twitchChannel || null,
      authRequired: status.authRequired ?? false,
      botAccountEnabled: status.botAccountEnabled ?? false,
      botConnected: status.botConnected ?? false,
      botLogin: status.botLogin || null,
      bots: status.bots ?? [],
      hiddenBots: sameList(prev.hiddenBots, hiddenBotsOf(status.bots ?? [])),
      botAuth: status.botAuth ?? IDLE_BOT_AUTH,
      preferredChatSender: status.preferredChatSender ?? 'bot',
      activeChatSender: status.activeChatSender ?? (status.botAccountEnabled && status.botConnected ? 'bot' : 'broadcaster'),
      activeChatSenderLogin: status.activeChatSenderLogin || (status.botAccountEnabled && status.botConnected ? status.botLogin : status.twitchChannel) || null,
      statusReceived: true,
      // If disconnected, clear avatar unless channel matches
      broadcasterAvatarUrl: status.twitchConnected ? prev.broadcasterAvatarUrl : null,
      broadcasterDisplayName: status.twitchConnected ? prev.broadcasterDisplayName : null,
    })),
  setCoreConnected: (connected) => set({ coreConnected: connected, statusReceived: true }),
  setMaximized: (value) => set({ isMaximized: value }),
  setBroadcasterProfile: (avatarUrl, displayName) => set({ broadcasterAvatarUrl: avatarUrl, broadcasterDisplayName: displayName }),
}));
