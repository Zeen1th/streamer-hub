import { useEffect, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { Titlebar } from './components/titlebar/Titlebar';
import { WindowResizeHandles } from './components/titlebar/WindowResizeHandles';
import { AppSidebar } from './components/layout/AppSidebar';
import { HomeView } from './components/tools/home/HomeView';
import { CommandsView } from './components/commands/CommandsView';
import { SettingsView } from './components/tools/settings/SettingsView';
import { ChatView } from './components/tools/chat/ChatView';
import { ActivityLog } from './components/tools/counter/ActivityLog';
import { Button } from './components/ui/Button';
import { cn } from './lib/cn';
import { t } from './i18n/translations';
import { resolveTheme, skinFor, type ResolvedTheme } from './lib/theme';
import { isMockMode, rpc } from './rpc';
import { Channels, Events } from './rpc/contracts';
import { useConnectionStore } from './store/connectionStore';
import { useCounterStore } from './store/counterStore';
import { useAutoReplyStore } from './store/autoReplyStore';
import { useSequenceStore } from './store/sequenceStore';
import { useVideoRequestStore } from './store/videoRequestStore';
import { useClipRequestStore } from './store/clipRequestStore';
import { useChatOverlayStore, useObsChatOverlayStore } from './store/chatOverlayStore';
import { useObsChatStore } from './store/obsChatStore';
import { useTikTokStore } from './store/tiktokStore';
import { useLogStore } from './store/logStore';
import { useKeybindStore } from './store/keybindStore';
import { useProfileStore } from './store/profileStore';
import { useSettingsStore } from './store/settingsStore';
import { useToolStore } from './store/toolStore';
import { useUpdateStore } from './store/updateStore';
import { startFirstBoardSync, useStatsStore } from './store/statsStore';
import { startStreamStatusPolling } from './store/streamStatus';
import { usePerksStore } from './store/perksStore';
import { useTourStore } from './store/tourStore';
import { GuidedTour } from './components/tour/GuidedTour';
import { useChatterStore } from './store/chatterStore';
import { useVoteStore } from './store/voteStore';
import { ObsChatView } from './components/tools/chat/ObsChatView';
import { ChatSectionTabs } from './components/tools/chat/ChatSectionTabs';
import { VotesView } from './components/tools/votes/VotesView';
import { AlertCompressorView } from './components/tools/alerts/AlertCompressorView';
import { useAlertCompressorStore } from './store/alertCompressorStore';
import { AutoUpdateToast } from './components/updates/AutoUpdateToast';
import { LeadModReminder } from './components/moderation/LeadModReminder';
import { UndoToast } from './components/undo/UndoToast';
import { undoManager } from './store/undoStore';
import { shortcutKey } from './lib/shortcutKey';
import { useEmoteStore } from './store/emoteStore';
import { useGiftStore } from './store/giftStore';
import { WhatsNewDialog } from './components/updates/WhatsNewDialog';
import { ThemeIntroDialog } from './components/updates/ThemeIntroDialog';
import { ReauthPromptModal } from './components/modals/ReauthPromptModal';

/** First run: once the language is picked, a new streamer gets the guided tour (after the app has drawn itself). */
function chooseFirstLanguage(language: 'en' | 'ar') {
  useSettingsStore.getState().setLanguage(language);
  window.setTimeout(() => useTourStore.getState().startIfNew(), 700);
}

export default function App() {
  const tab = useToolStore((s) => s.activeTab);
  const language = useSettingsStore((s) => s.language);
  const theme = useSettingsStore((s) => s.theme);
  const recoveryNotice = useSettingsStore((s) => s.recoveryNotice);
  const twitchConnected = useConnectionStore((s) => s.twitchConnected);
  const twitchChannel = useConnectionStore((s) => s.twitchChannel);
  const statusReceived = useConnectionStore((s) => s.statusReceived);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(theme, window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false),
  );
  const lang = language === 'ar' ? 'ar' : 'en';

  useEffect(() => {
    if (twitchConnected && twitchChannel) {
      const username = twitchChannel.replace(/^#+/, '');
      rpc.invoke(Channels.TwitchCheckAvatar, { username })
        .then((res) => {
          if (res.ok && res.avatarUrl) {
            useConnectionStore.getState().setBroadcasterProfile(
              res.avatarUrl,
              res.displayName || res.username || username,
            );
          }
        })
        .catch(() => undefined);
    } else {
      useConnectionStore.getState().setBroadcasterProfile(null, null);
    }
  }, [twitchConnected, twitchChannel]);

  useEffect(() => {
    document.documentElement.dir = 'ltr';
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved = resolveTheme(theme, media?.matches ?? false);
      setResolvedTheme(resolved);
      document.documentElement.dataset.theme = resolved;
      document.documentElement.classList.toggle('theme-dark', resolved !== 'light');
      document.documentElement.dataset.skin = skinFor(theme);
      // The desktop host sets this when the window sits on a Windows 11 Mica backdrop
      if ((window as { __nativeBackdrop?: string }).__nativeBackdrop === 'mica') {
        document.documentElement.dataset.backdrop = 'mica';
      }
    };
    apply();
    media?.addEventListener('change', apply);
    return () => media?.removeEventListener('change', apply);
  }, [theme]);

  // Fluent picks the Windows 11 material behind the window; other themes paint over it, so they keep plain Mica
  const fluentBackdrop = useSettingsStore((s) => s.fluentBackdrop);
  useEffect(() => {
    const kind = theme === 'fluent' ? fluentBackdrop : 'mica';
    document.documentElement.dataset.material = kind;
    if ((window as { __nativeBackdrop?: string }).__nativeBackdrop !== 'mica') return;
    rpc.invoke(Channels.WindowSetBackdrop, { kind }).catch(() => undefined);
  }, [theme, fluentBackdrop]);

  const effectiveScale = useSettingsStore((s) => s.effectiveScale);

  useEffect(() => {
    const root = document.documentElement as HTMLElement;
    root.style.setProperty('--app-ui-scale', String(effectiveScale));
    if (isMockMode) {
      // Browser preview has no host to zoom the page, so fall back to CSS zoom there
      root.style.zoom = String(effectiveScale);
      return;
    }
    // Real app: zoom the WebView itself (like browser page zoom) so layout and mouse coordinates stay consistent
    root.style.zoom = '';
    void rpc.invoke(Channels.WindowSetZoom, { factor: effectiveScale }).catch(() => undefined);
  }, [effectiveScale]);

  useEffect(() => {
    const handleScreenChange = () => {
      useSettingsStore.getState().refreshAutoScale();
    };
    window.addEventListener('resize', handleScreenChange);
    return () => window.removeEventListener('resize', handleScreenChange);
  }, []);

  useEffect(() => {
    const handleZoomHotkeys = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const key = shortcutKey(e);
      if (key === '=' || key === '+') {
        e.preventDefault();
        useSettingsStore.getState().adjustScale(0.05);
      } else if (key === '-' || key === '_') {
        e.preventDefault();
        useSettingsStore.getState().adjustScale(-0.05);
      } else if (key === '0') {
        e.preventDefault();
        useSettingsStore.getState().resetScale();
      }
    };
    window.addEventListener('keydown', handleZoomHotkeys);
    return () => window.removeEventListener('keydown', handleZoomHotkeys);
  }, []);

  useEffect(() => { void useUpdateStore.getState().check(); }, []);
  useEffect(() => {
    // The host copy first, so the first poll counts streams against the saved timed VIPs
    void usePerksStore.getState().loadFromHost().finally(startStreamStatusPolling);
  }, []);
  // Once the language is known (first run: once it is picked) a streamer with no commands gets the Starter profile, built in that language
  useEffect(() => { if (language) void useProfileStore.getState().ensureStarter(); }, [language]);

  // Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) on the Commands tab. Text fields keep their own undo, and an open dialog
  // owns the keyboard, so neither is intercepted.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      // by physical key too, so it works with an Arabic keyboard layout
      const key = shortcutKey(e);
      const undo = key === 'z' && !e.shiftKey;
      const redo = key === 'y' || (key === 'z' && e.shiftKey);
      if (!undo && !redo) return;
      if (useToolStore.getState().activeTab !== 'commands') return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      if (undo) undoManager.undo();
      else undoManager.redo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Repeating-message timers (sequences with a Timer trigger)
  useEffect(() => {
    const tick = window.setInterval(() => void useSequenceStore.getState().tickTimers(), 5_000);
    return () => window.clearInterval(tick);
  }, []);

  // Automatic updates: look shortly after launch (may install after a cancelable countdown), then every few hours
  // (an update found mid-session waits for the next launch so a live stream is never restarted).
  useEffect(() => {
    const first = window.setTimeout(() => void useUpdateStore.getState().runAutoCheck('startup'), 8_000);
    const periodic = window.setInterval(() => void useUpdateStore.getState().runAutoCheck('periodic'), 6 * 60 * 60 * 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(periodic);
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    const offStatus = rpc.on(Events.CoreStatusChanged, (status) => {
      useConnectionStore.getState().setStatus(status);
      useChatOverlayStore.getState().setCoreConnected(status.coreConnected);
      useObsChatOverlayStore.getState().setCoreConnected(status.coreConnected);
    });
    const offMaximized = rpc.on(Events.WindowMaximizedChanged, (payload) => useConnectionStore.getState().setMaximized(payload.isMaximized));
    const offChat = rpc.on(Events.TwitchChatMessage, (message) => {
      // Shared chat: the other channel's viewers can still be seen in the overlay, but they are not our
      // viewers: no commands, counters, triggers, votes, stats, firsts or chatter list.
      // A TikTok line never arrives here (it has its own event), but if one ever did it is display only too.
      const shared = message.isSharedChat === true || message.platform === 'tiktok';
      if (!shared) {
        useChatterStore.getState().recordChatter({
          userId: message.userId,
          login: message.userLogin || message.username,
          displayName: message.displayName || message.username,
          username: message.username,
          avatarUrl: message.avatarUrl,
          isMod: message.isMod || !!message.isLeadMod,
          isLeadMod: !!message.isLeadMod,
          isVip: message.isVip,
          isSubscriber: message.isSubscriber,
        });
        useStatsStore.getState().observeChat(message);
        useStatsStore.getState().recordMessage(message);
        usePerksStore.getState().onChatMessage(message);
        useCounterStore.getState().handleChatMessage(message);
        useAutoReplyStore.getState().handleChatMessage(message);
        useSequenceStore.getState().handleChatMessage(message);
        useVoteStore.getState().handleChatMessage(message);
      }
      useLogStore.getState().addLocal({ kind: 'chat', message: message.message, username: message.username });
      useChatOverlayStore.getState().addMessage(message);
      useObsChatOverlayStore.getState().addMessage(message);
      useObsChatStore.getState().addMessage(message);
    });
    // TikTok LIVE: shown in the overlays and the streamer chat only. Never passed to commands, counters,
    // sequences, votes, stats or the chatter list, so a TikTok viewer cannot fire anything on Twitch.
    const offTikTokChat = rpc.on(Events.TikTokChatMessage, (message) => {
      const line = { ...message, platform: 'tiktok' as const };
      useChatOverlayStore.getState().addMessage(line);
      useObsChatOverlayStore.getState().addMessage(line);
      useObsChatStore.getState().addMessage(line);
    });
    const offTikTokStatus = rpc.on(Events.TikTokStatusChanged, (status) => useTikTokStore.getState().setStatus(status));
    void useTikTokStore.getState().load();
    // If the Twitch panel is already paired, push the current board so it is never stale after a restart
    startFirstBoardSync();
    const offRedemption = rpc.on(Events.TwitchChannelPointsRedeemed, (redemption) => {
      useSequenceStore.getState().handleChannelPointsRedemption(redemption);
      useAutoReplyStore.getState().handleChannelPointsRedemption(redemption);
    });
    const offRaid = rpc.on(Events.TwitchRaid, (raid) => {
      useSequenceStore.getState().handleRaid(raid);
    });
    const offFollow = rpc.on(Events.TwitchFollow, (follow) => {
      useSequenceStore.getState().handleFollow(follow);
    });
    const offWatchStreak = rpc.on(Events.TwitchWatchStreak, (event) => {
      useSequenceStore.getState().handleWatchStreak(event);
    });
    const offObsStatus = rpc.on(Events.ObsWebsocketStatusChanged, (status) => {
      useSequenceStore.getState().setObsConnected(status.connected);
      useSequenceStore.getState().fetchObsStatus().catch(() => undefined);
      if (status.connected) {
        useSequenceStore.getState().fetchObsAudioSources().catch(() => undefined);
      }
    });
    const offProfile = rpc.on(Events.TwitchUserProfile, (payload) => {
      useChatterStore.getState().recordChatter({
        userId: payload.userId,
        avatarUrl: payload.avatarUrl,
      });
      useChatOverlayStore.getState().applyProfile(payload.userId, payload.avatarUrl, payload.color);
      useObsChatOverlayStore.getState().applyProfile(payload.userId, payload.avatarUrl, payload.color);
      useObsChatStore.getState().applyProfile(payload.userId, payload.avatarUrl, payload.color);
    });
    const offCleared = rpc.on(Events.TwitchChatCleared, (payload) => {
      useChatOverlayStore.getState().clearByScope(payload.scope, payload.id);
      useObsChatOverlayStore.getState().clearByScope(payload.scope, payload.id);
      useObsChatStore.getState().clearByScope(payload.scope, payload.id);
    });
    const offCoreLog = rpc.on(Events.CoreLog, (payload) => useLogStore.getState().addLocal({ kind: 'system', message: payload.message }));
    const offProfiles = rpc.on(Events.ProfilesChanged, (state) => { void useProfileStore.getState().applyState(state); });
    const offKeybind = rpc.on(Events.KeybindTriggered, ({ bindingId }) => useKeybindStore.getState().trigger(bindingId));
    const offTitle = rpc.on(Events.TwitchTitleChanged, (payload) => {
      window.dispatchEvent(new CustomEvent('twitch-title-changed', { detail: payload.title }));
    });
    const offVotes = rpc.on(Events.VotesChanged, (poll) => {
      useVoteStore.getState().applyRemotePoll(poll);
    });
    const offAlertsProgress = rpc.on(Events.AlertsProgress, (p) => {
      useAlertCompressorStore.getState().handleProgress(p);
    });
    const offAlertsCompleted = rpc.on(Events.AlertsCompleted, (res) => {
      useAlertCompressorStore.getState().handleCompleted(res);
    });
    const offAlertsDownload = rpc.on(Events.AlertsDownloadProgress, (p) => {
      useAlertCompressorStore.getState().handleDownloadProgress(p.percent);
    });
    const offClipRequestEnded = rpc.on(Events.OverlayClipRequestEnded, ({ requestId, reason }) => {
      useClipRequestStore.getState().handleEnded(requestId, reason);
    });
    const offVideoEnded = rpc.on(Events.OverlayVideoEnded, ({ requestId, reason }) => {
      useVideoRequestStore.getState().handleEnded(requestId, reason);
    });

    const boot = async () => {
      try {
        const status = await rpc.invoke(Channels.CoreGetStatus);
        if (!disposed) {
          useConnectionStore.getState().setStatus(status);
          useChatOverlayStore.getState().setCoreConnected(status.coreConnected);
          useObsChatOverlayStore.getState().setCoreConnected(status.coreConnected);
        }
      } catch {
        if (!disposed) {
          useConnectionStore.getState().setCoreConnected(false);
          useChatOverlayStore.getState().setCoreConnected(false);
          useObsChatOverlayStore.getState().setCoreConnected(false);
        }
      }
      try { const maximized = await rpc.invoke(Channels.WindowIsMaximized); if (!disposed) useConnectionStore.getState().setMaximized(maximized.isMaximized); } catch { void 0; }
      try { await useProfileStore.getState().load(); } catch { void 0; }
      try { await useKeybindStore.getState().load(); } catch { void 0; }
      try { const counters = await rpc.invoke(Channels.CountersGetState); if (!disposed) useCounterStore.getState().hydrate(counters); } catch { void 0; }
      try {
        const rules = await rpc.invoke(Channels.AutoRepliesGetState);
        if (!disposed) useAutoReplyStore.getState().hydrate(rules);
        const settings = await rpc.invoke(Channels.AutoRepliesSettingsGet);
        if (!disposed) useAutoReplyStore.getState().hydrateGlobalSettings(settings);
      } catch { void 0; }
      try {
        const sequences = await rpc.invoke(Channels.SequencesGetState);
        if (!disposed) useSequenceStore.getState().hydrate(sequences);
      } catch { void 0; }
      void useEmoteStore.getState().load();
      void useGiftStore.getState().load();
      // Everything saved is loaded: this is where Ctrl+Z history starts
      if (!disposed) undoManager.arm();
      try {
        if (!disposed) {
          await Promise.all([
            useChatOverlayStore.getState().load(),
            useObsChatOverlayStore.getState().load(),
            useVoteStore.getState().loadState(),
          ]);
        }
      } catch { void 0; }
      try {
        const settings = await rpc.invoke(Channels.SettingsGetState);
        if (!disposed) {
          useSettingsStore.getState().hydrate(settings.twitch.clientId, settings.twitch.clientSecret, settings.language, settings.botAccountEnabled, settings.preferredChatSender, settings.startupEnabled, settings.closeToTray);
          if (settings.recovery) useSettingsStore.setState({ recoveryNotice: settings.recovery });
        }
      } catch { void 0; }
      try { const keys = await rpc.invoke(Channels.OpenRouterGetState); if (!disposed) useSettingsStore.getState().hydrateOpenRouter(keys.configured, keys.groqConfigured); } catch { void 0; }
      try {
        if (!disposed) {
          useSequenceStore.getState().fetchObsStatus().catch(() => undefined);
          useSequenceStore.getState().fetchObsAudioSources().catch(() => undefined);
        }
      } catch { void 0; }
    };
    void boot();

    const poll = window.setInterval(() => {
      rpc.invoke(Channels.CoreGetStatus).then((status) => {
        useConnectionStore.getState().setStatus(status);
        useChatOverlayStore.getState().setCoreConnected(status.coreConnected);
        useObsChatOverlayStore.getState().setCoreConnected(status.coreConnected);
      }).catch(() => {
        useConnectionStore.getState().setCoreConnected(false);
        useChatOverlayStore.getState().setCoreConnected(false);
        useObsChatOverlayStore.getState().setCoreConnected(false);
      });
    }, 10000);

    return () => {
      disposed = true;
      offStatus(); offMaximized(); offChat(); offTikTokChat(); offTikTokStatus(); offRedemption(); offRaid(); offFollow(); offWatchStreak(); offObsStatus(); offProfile(); offCleared(); offCoreLog(); offKeybind(); offProfiles(); offTitle(); offVotes();
      offAlertsProgress(); offAlertsCompleted(); offAlertsDownload(); offVideoEnded(); offClipRequestEnded();
      window.clearInterval(poll);
    };
  }, []);

  return (
    <div
      data-app={resolvedTheme}
      data-skin={skinFor(theme)}
      className={cn(
        'app-shell flex h-full w-full flex-col overflow-hidden font-sans text-ink',
        resolvedTheme === 'dark' ? 'bg-[#1a2228]' : 'bg-surface',
      )}
      style={{ minWidth: 'min(900px, 100vw)' }}
    >
      <Titlebar />
      {recoveryNotice && (
        <div role="alert" className="flex min-h-[44px] shrink-0 items-center gap-3 border-b border-amber-500/25 bg-amber-500/10 px-4 py-1.5">
          <TriangleAlert size={16} className="shrink-0 text-amber-400" aria-hidden />
          <p className="min-w-0 flex-1 text-[12px] leading-snug text-ink" dir="auto">
            {recoveryNotice.restoredFrom
              ? t(lang, recoveryNotice.savedAs ? 'recovery.restoredDamaged' : 'recovery.restoredMissing', { saved: recoveryNotice.savedAs ?? '' })
              : t(lang, 'recovery.unreadable', { saved: recoveryNotice.savedAs ?? '' })}
          </p>
          <Button size="sm" variant="outline" onClick={() => useSettingsStore.getState().dismissRecoveryNotice()}>{t(lang, 'recovery.dismiss')}</Button>
        </div>
      )}
      {statusReceived && !twitchConnected && (
        <div className="flex min-h-[44px] shrink-0 items-center gap-3 border-b border-amber-500/25 bg-amber-500/10 px-4">
          <TriangleAlert size={16} className="shrink-0 text-amber-400" aria-hidden />
          <div className="min-w-0 flex-1 text-[12px] text-ink">
            <strong className="text-amber-300">{t(lang, 'workspace.noCommandsFire')}</strong>{' '}
            <span className="text-muted">{t(lang, 'workspace.disconnectedExplanation')}</span>
          </div>
          <Button size="sm" onClick={() => rpc.invoke(Channels.TwitchAuthorize).catch(() => undefined)}>{t(lang, 'workspace.connectTwitch')}</Button>
        </div>
      )}
      {language === '' ? (
        <main className="flex min-h-0 flex-1 items-center justify-center bg-surface">
          <section className="w-[420px] rounded-xl border border-rule bg-surface-3 p-6 text-center shadow-xl" aria-labelledby="language-title">
            <h1 id="language-title" className="font-sans text-xl font-bold tracking-tight text-ink">{t(lang, 'firstrun.title')}</h1>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <Button size="lg" variant="outline" onClick={() => chooseFirstLanguage('ar')}>{t(lang, 'firstrun.arabic')}</Button>
              <Button size="lg" variant="outline" onClick={() => chooseFirstLanguage('en')}>{t(lang, 'firstrun.english')}</Button>
            </div>
          </section>
        </main>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <AppSidebar />
          <main data-content-layer className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#23282e]">
            {tab === 'home' && <HomeView />}
            {tab === 'commands' && <CommandsView />}
            {(tab === 'overlay' || tab === 'obs-chat') && <ChatSectionTabs />}
            {tab === 'overlay' && <ChatView target="overlay" />}
            {tab === 'obs-chat' && <ObsChatView />}
            {tab === 'votes' && <VotesView />}
            {tab === 'alerts' && <AlertCompressorView />}
            {tab === 'activity' && <ActivityLog className="min-h-0 flex-1" />}
            {tab === 'settings' && <SettingsView />}
          </main>
        </div>
      )}
      <ReauthPromptModal />
      <UndoToast />
      <WhatsNewDialog />
      <ThemeIntroDialog />
      <GuidedTour />
      <AutoUpdateToast />
      <LeadModReminder />
      <WindowResizeHandles />
    </div>
  );
}
