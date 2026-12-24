using System.Text.Json;
using System.Text.Json.Serialization;

namespace StreamerHub.Core.Rpc;

public static class Json
{
    public static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
    };

    public static string Serialize(object? value) => JsonSerializer.Serialize(value, Options);

    public static T? Deserialize<T>(JsonElement element) =>
        JsonSerializer.Deserialize<T>(element.GetRawText(), Options);
}

public sealed record RpcEnvelope
{
    [JsonPropertyName("v")] public int V { get; init; } = 1;
    [JsonPropertyName("id")] public string Id { get; init; } = string.Empty;
    [JsonPropertyName("kind")] public string Kind { get; init; } = "request";
    [JsonPropertyName("channel")] public string Channel { get; init; } = string.Empty;
    [JsonPropertyName("payload")] public JsonElement? Payload { get; init; }
    [JsonPropertyName("error")] public string? Error { get; init; }
}

public static class Channels
{
    public const string WindowMinimize = "window/minimize";
    public const string ChatGetEmotes = "chat/get-emotes";
    public const string ChatGetGifts = "chat/get-gifts";
    public const string ChatSendInput = "chat/send-input";
    public const string WindowSetZoom = "window/set-zoom";
    public const string WindowSetBackdrop = "window/set-backdrop";
    public const string WindowMaximizeToggle = "window/maximize-toggle";
    public const string WindowClose = "window/close";
    public const string WindowIsMaximized = "window/is-maximized";
    public const string CoreGetStatus = "core/get-status";
    public const string CountersGetState = "counters/get-state";
    public const string CountersSetCount = "counters/set-count";
    public const string CountersSave = "counters/save";
    public const string CountersDelete = "counters/delete";
    public const string KeybindsGetState = "keybinds/get-state";
    public const string KeybindsSave = "keybinds/save";
    public const string ObsWrite = "obs/write";
    public const string DialogSaveFile = "dialog/save-file";
    public const string LogAppend = "log/append";
    public const string TwitchAuthorize = "twitch/authorize";
    public const string TwitchForget = "twitch/forget";
    public const string TwitchBotAuthorize = "twitch/bot-authorize";
    public const string TwitchBotForget = "twitch/bot-forget";
    public const string TwitchBotSimulate = "twitch/bot-simulate";
    public const string TwitchBotSetMain = "twitch/bot-set-main";
    public const string TwitchBotAuthorizeCancel = "twitch/bot-authorize-cancel";
    public const string TwitchBotReconnect = "twitch/bot-reconnect";
    public const string TwitchBotSetLeaderboard = "twitch/bot-set-leaderboard";
    public const string SettingsGetState = "settings/get-state";
    public const string SettingsSave = "settings/save";
    public const string ProfilesGetState = "profiles/get-state";
    public const string ProfilesSwitch = "profiles/switch";
    public const string ProfilesAdd = "profiles/add";
    public const string ProfilesDuplicate = "profiles/duplicate";
    public const string ProfilesRename = "profiles/rename";
    public const string ProfilesDelete = "profiles/delete";
    public const string ProfilesSeedStarter = "profiles/seed-starter";
    public const string SettingsListBackups = "settings/list-backups";
    public const string SettingsRestoreBackup = "settings/restore-backup";
    public const string SettingsResetAll = "settings/reset-all";
    public const string StatsBackupSave = "stats/backup-save";
    public const string StatsBackupLoad = "stats/backup-load";
    public const string StatsBackupsList = "stats/backups-list";
    public const string StatsBackupRestore = "stats/backup-restore";
    public const string SettingsExportShare = "settings/export-share";
    public const string SettingsImportShareChoose = "settings/import-share-choose";
    public const string SettingsImportShareApply = "settings/import-share-apply";
    public const string ChatOverlayGetState = "chat-overlay/get-state";
    public const string ChatOverlaySaveSettings = "chat-overlay/save-settings";
    public const string ChatOverlayGetUrl = "chat-overlay/get-url";
    public const string SystemListFonts = "system/list-fonts";
    public const string OpenRouterGetState = "openrouter/get-state";
    public const string OpenRouterSave = "openrouter/save";
    public const string WindowBeginDrag = "window/begin-drag";
    public const string WindowBeginResize = "window/begin-resize";
    public const string AutoRepliesGetState = "auto-replies/get-state";
    public const string AutoRepliesSettingsGet = "auto-replies/settings-get";
    public const string AutoRepliesSettingsSave = "auto-replies/settings-save";
    public const string AutoRepliesSave = "auto-replies/save";
    public const string AutoRepliesDelete = "auto-replies/delete";
    public const string SequencesGetState = "sequences/get-state";
    public const string SequencesSave = "sequences/save";
    public const string SequencesDelete = "sequences/delete";
    public const string TwitchChannelPointsGetRewards = "twitch/channel-points-get-rewards";
    public const string TwitchSendChatMessage = "twitch/send-chat-message";
    public const string TwitchGetTitle = "twitch/get-title";
    public const string TwitchUpdateTitle = "twitch/update-title";
    public const string TwitchSearchCategories = "twitch/search-categories";
    public const string TwitchSetCategory = "twitch/set-category";
    public const string TwitchGetTitleFilePath = "twitch/get-title-file-path";
    public const string AutoRepliesGenerate = "auto-replies/generate";
    public const string TwitchCheckAvatar = "twitch/check-avatar";
    public const string TwitchModerationCheckMod = "twitch/moderation/check-mod";
    public const string TwitchModerationTimeout = "twitch/moderation/timeout";
    public const string TwitchModerationSmartTimeout = "twitch/moderation/smart-timeout";
    public const string TwitchModerationBan = "twitch/moderation/ban";
    public const string TwitchModerationUnban = "twitch/moderation/unban";
    public const string TwitchModerationMod = "twitch/moderation/mod";
    public const string TwitchModerationUnmod = "twitch/moderation/unmod";
    public const string TwitchModerationVip = "twitch/moderation/vip";
    public const string TwitchModerationUnvip = "twitch/moderation/unvip";
    public const string TwitchModerationStealVip = "twitch/moderation/steal-vip";
    public const string TwitchPinMessage = "twitch/pin-message";
    public const string PerksLoad = "perks/load";
    public const string PerksSave = "perks/save";
    public const string TwitchModerationClear = "twitch/moderation/clear";
    public const string TwitchModerationDeleteMessage = "twitch/moderation/delete-message";
    public const string TwitchModerationShoutout = "twitch/moderation/shoutout";
    public const string TwitchCreateClip = "twitch/create-clip";
    public const string TwitchGetStreamStatus = "twitch/get-stream-status";
    public const string ChatOverlayTestMessage = "chat-overlay/test-message";
    public const string ChatOverlayReload = "chat-overlay/reload";
    public const string ChatOverlaySetPreview = "chat-overlay/set-preview";
    public const string ChatOverlaysList = "chat-overlays/list";
    public const string ChatOverlaysSave = "chat-overlays/save";
    public const string ChatOverlaysDelete = "chat-overlays/delete";
    public const string ObsChatGetState = "obs-chat/get-state";
    public const string ObsChatSaveSettings = "obs-chat/save-settings";
    public const string ObsChatGetUrl = "obs-chat/get-url";
    public const string ObsChatReload = "obs-chat/reload";
    public const string ObsChatSetPreview = "obs-chat/set-preview";
    public const string UpdateCheck = "update/check";
    public const string UpdateInstall = "update/install";
    public const string VotesGetState = "votes/get-state";
    public const string VotesSave = "votes/save";
    public const string VotesReset = "votes/reset";
    public const string VotesGenerateAi = "votes/generate-ai";
    public const string AudioPlaySound = "audio/play-sound";
    public const string AudioMuteMic = "audio/mute-mic";
    public const string AudioSpeakTts = "audio/speak-tts";
    public const string DialogOpenFile = "dialog/open-file";
    public const string AlertsGetFfmpegStatus = "alerts/get-ffmpeg-status";
    public const string AlertsDownloadFfmpeg = "alerts/download-ffmpeg";
    public const string AlertsInspect = "alerts/inspect";
    public const string AlertsCompress = "alerts/compress";
    public const string AlertsCancel = "alerts/cancel";
    public const string AlertsOpenFolder = "alerts/open-folder";
    public const string AlertsOpenFile = "alerts/open-file";
    public const string AlertsSaveDroppedFile = "alerts/save-dropped-file";
    public const string AlertsGetTempSettings = "alerts/get-temp-settings";
    public const string AlertsSetTempSettings = "alerts/set-temp-settings";
    public const string AlertsDiscardTemp = "alerts/discard-temp";
    public const string DialogPickFolder = "dialog/pick-folder";
    public const string DialogPickTextFile = "dialog/pick-text-file";
    public const string DevLuckGet = "dev-luck/get";
    public const string PanelGetStatus = "panel/status";
    public const string PanelCreateCode = "panel/create-code";
    public const string PanelPublish = "panel/publish";
    public const string PanelDisconnect = "panel/disconnect";
    public const string TwitchDashboardGetState = "twitch-dashboard/get-state";
    public const string TwitchDashboardLogin = "twitch-dashboard/login";
    public const string TwitchDashboardLogout = "twitch-dashboard/logout";
    public const string TwitchDashboardSetEnabled = "twitch-dashboard/set-enabled";
    public const string TwitchDashboardOpenRoles = "twitch-dashboard/open-roles";
    public const string TwitchDashboardRetryLead = "twitch-dashboard/retry-lead";
    public const string FilesReadLines = "files/read-lines";
    public const string ChatOverlayShowImage = "chat-overlay/show-image";
    public const string ChatOverlayHideImage = "chat-overlay/hide-image";
    public const string ChatOverlayShowClip = "chat-overlay/show-clip";
    public const string ChatOverlayGetImageUrl = "chat-overlay/get-image-url";
    public const string ChatOverlayShowVideo = "chat-overlay/show-video";
    public const string ChatOverlayStopVideo = "chat-overlay/stop-video";
    public const string VideoGetInfo = "video/get-info";
    public const string ClipRequestLookup = "clip-request/lookup";
    public const string ClipRequestShow = "clip-request/show";
    public const string ClipRequestStop = "clip-request/stop";
    public const string AiGenerateTrivia = "ai/generate-trivia";
    public const string ObsWebsocketGetStatus = "obs/websocket-get-status";
    public const string ObsWebsocketConnect = "obs/websocket-connect";
    public const string ObsWebsocketDisconnect = "obs/websocket-disconnect";
    public const string ObsWebsocketAutoDetect = "obs/websocket-auto-detect";
    public const string ObsWebsocketSetAutoConnect = "obs/websocket-set-auto-connect";
    public const string ObsGetAudioSources = "obs/get-audio-sources";
    public const string ObsMuteSource = "obs/mute-source";
    public const string TikTokGetStatus = "tiktok/get-status";
    public const string TikTokConnect = "tiktok/connect";
    public const string TikTokDisconnect = "tiktok/disconnect";
}

public static class Events
{
    public const string CoreStatusChanged = "core/status-changed";
    public const string TwitchChatMessage = "twitch/chat-message";
    /// <summary>A TikTok LIVE chat or event line. Its own event so it can never reach commands, counters or stats.</summary>
    public const string TikTokChatMessage = "tiktok/chat-message";
    public const string TikTokStatusChanged = "tiktok/status-changed";
    /// <summary>A profile resolved after its message was already published.</summary>
    public const string TwitchUserProfile = "twitch/user-profile";
    /// <summary>A moderator deleted a message, timed out a user, or cleared chat.</summary>
    public const string TwitchChatCleared = "twitch/chat-cleared";
    public const string TwitchChannelPointsRedeemed = "twitch/channel-points-redeemed";
    public const string TwitchTitleChanged = "twitch/title-changed";
    /// <summary>A lead moderator got mod back after a timeout; only the streamer can give Lead back in Twitch.</summary>
    public const string TwitchLeadModRestoreNeeded = "twitch/lead-mod-restore-needed";
    /// <summary>The app gave a lead moderator their Lead role back through the Twitch dashboard window.</summary>
    public const string TwitchLeadModRestored = "twitch/lead-mod-restored";
    public const string WindowMaximizedChanged = "window/maximized-changed";
    public const string CoreLog = "core/log";
    public const string KeybindTriggered = "keybind/triggered";
    /// <summary>The active command profile changed (switched, or the active one was deleted or seeded): the page reloads its commands.</summary>
    public const string ProfilesChanged = "profiles/changed";
    public const string TwitchRaid = "twitch/raid";
    public const string TwitchEmotes = "twitch/emotes";
    public const string TwitchGift = "twitch/gift";
    public const string ChatNotice = "chat/notice";
    public const string TwitchFollow = "twitch/follow";
    public const string TwitchWatchStreak = "twitch/watch-streak";
    public const string TwitchSub = "twitch/sub";
    public const string TwitchCheer = "twitch/cheer";
    public const string ObsWebsocketStatusChanged = "obs/websocket-status-changed";
    /// <summary>OBS started or stopped streaming, or its connection dropped (live: null).</summary>
    public const string ObsStreamChanged = "obs/stream-changed";
    /// <summary>Twitch announced that the channel went live or offline.</summary>
    public const string TwitchStreamLive = "twitch/stream-live";
    public const string VotesChanged = "votes/changed";
    public const string AlertsProgress = "alerts/progress";
    public const string AlertsCompleted = "alerts/completed";
    public const string AlertsDownloadProgress = "alerts/download-progress";
    public const string AlertsFileDropped = "alerts/file-dropped";
    /// <summary>The image browser source finished (or gave up on) a viewer's requested video.</summary>
    public const string OverlayVideoEnded = "overlay/video-ended";
    /// <summary>The clip request browser source finished (or gave up on) a viewer's requested clip.</summary>
    public const string OverlayClipRequestEnded = "overlay/clip-request-ended";
}


