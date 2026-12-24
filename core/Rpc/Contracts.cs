using System.Text.Json;
using System.Text.Json.Serialization;

namespace StreamerHub.Core.Rpc;

public sealed record CounterCommandConfig
{
    public string CommandName { get; init; } = "deaths";
    public string Permission { get; init; } = "everyone";
    public int CooldownSeconds { get; init; } = 10;
}

/// <summary>
/// The optional "set to a number" command (for example "!set 6000"). Off by default and limited to mods, because it
/// lets chat jump the counter to any value.
/// </summary>
public sealed record CounterSetCommandConfig
{
    public bool Enabled { get; init; }
    public string CommandName { get; init; } = "set";
    public string Permission { get; init; } = "mod";
    public int CooldownSeconds { get; init; }
}

public sealed record CounterConfig
{
    public CounterCommandConfig Increase { get; init; } = new();
    public CounterCommandConfig Decrease { get; init; } = new() { CommandName = "deathsdown" };
    public CounterCommandConfig Reset { get; init; } = new() { CommandName = "deathsreset", CooldownSeconds = 0 };
    public CounterSetCommandConfig Set { get; init; } = new();
}

public sealed record Counter
{
    public string Id { get; init; } = string.Empty;
    /// <summary>Folder on the Commands page (its name). Null = not in a folder.</summary>
    public string? Folder { get; init; }
    public string Name { get; init; } = "Deaths";
    public int Count { get; init; }
    public CounterConfig Commands { get; init; } = new();
    public ObsOutputConfig Obs { get; init; } = new();
    public bool TitleEnabled { get; init; }
    public string TitleTemplate { get; init; } = string.Empty;
    public TwitchCategory? TitleCategory { get; init; }
}

public sealed record KeybindChord
{
    public string Key { get; init; } = string.Empty;
    public string? Modifier { get; init; }
}

public sealed record ActionKeybind
{
    public string Id { get; init; } = string.Empty;
    public bool Enabled { get; init; } = true;
    public string TargetType { get; init; } = "counter";
    public string TargetId { get; init; } = string.Empty;
    public string Action { get; init; } = "increase";
    public KeybindChord Chord { get; init; } = new();
}

public sealed record KeybindRegistration(string BindingId, string Status, string? Error = null);
public sealed record KeybindState(IReadOnlyList<ActionKeybind> Bindings, IReadOnlyList<KeybindRegistration> Registrations);

public sealed record ObsOutputConfig
{
    public bool Enabled { get; init; } = true;
    public string FilePath { get; init; } = string.Empty;
    public string Template { get; init; } = "Deaths: {count}";
}

public sealed record TwitchSettings
{
    public string ClientId { get; init; } = string.Empty;
    public string ClientSecret { get; init; } = string.Empty;
}

public sealed record AutoReply
{
    public string Id { get; init; } = string.Empty;
    /// <summary>Folder on the Commands page (its name). Null = not in a folder.</summary>
    public string? Folder { get; init; }
    public List<string> Triggers { get; init; } = new();
    public string Trigger { get; init; } = string.Empty;
    public string Response { get; init; } = string.Empty;
    public bool Enabled { get; init; } = true;
    public bool ResponseEnabled { get; init; } = true;
    public int CooldownSeconds { get; init; } = 30;
    public int UserCooldownSeconds { get; init; }
    public bool TitleActionEnabled { get; init; }
    public string TitleTemplate { get; init; } = string.Empty;
    public TwitchCategory? TitleCategory { get; init; }
    public int TitleStart { get; init; } = 1;
    public int TitleCount { get; init; } = 1;
    public string TitleIncreaseCommand { get; init; } = string.Empty;
    public string TitleDecreaseCommand { get; init; } = string.Empty;
    public bool ThemeActionEnabled { get; init; }
    public string ThemeActionMode { get; init; } = "dark";
    public List<TitleCounter> TitleCounters { get; init; } = new();
    public string MinimumRank { get; init; } = "everyone";
    public int AiUserCooldownSeconds { get; init; } = 60;
    public string MatchMode { get; init; } = "exact";
    public string ResponseMode { get; init; } = "static";
    public string AiInstructions { get; init; } = string.Empty;
    public string AgentName { get; init; } = string.Empty;
    public string AgentRole { get; init; } = string.Empty;
    public string AgentContext { get; init; } = string.Empty;
    public string AiModel { get; init; } = "qwen/qwen3.8-27b:free";
    public string AiProvider { get; init; } = "openrouter";
    public int AiMaxTokens { get; init; } = 120;
    public string AiFallback { get; init; } = string.Empty;
    public string AiUserRestriction { get; init; } = "none";
    public List<string> AiTargetUsers { get; init; } = new();
    public List<AiConditionRule> AiConditions { get; init; } = new();
    public string? SenderRole { get; init; } = "default";
    public bool AiWebSearch { get; init; } = true;
    public string? ChannelPointsRewardId { get; init; } = string.Empty;
    public string? ChannelPointsRewardTitle { get; init; } = string.Empty;
}

public sealed record AiConditionRule
{
    public string Id { get; init; } = string.Empty;
    public string IfType { get; init; } = "username";
    public string IfValue { get; init; } = string.Empty;
    public string ThenType { get; init; } = "instructions";
    public string ThenValue { get; init; } = string.Empty;
}

public sealed record TitleCounter
{
    public string Id { get; init; } = string.Empty;
    public int Start { get; init; } = 1;
    public int Count { get; init; } = 1;
}

public sealed record AutoReplySettings
{
    public int GlobalAiCooldownSeconds { get; init; }
    public int GlobalAiUserCooldownSeconds { get; init; } = 60;
}

public sealed record OpenRouterSettingsState
{
    public bool Configured { get; init; }
    public bool GroqConfigured { get; init; }
}

public sealed record SequenceStep
{
    /// <summary>
    /// Step fields the UI owns that are not mirrored here (for example the Smart Timeout shield: modProtectedUsers,
    /// modProtectedRoles, modProtectedMessage). Without this they were silently dropped on every save.
    /// </summary>
    [JsonExtensionData]
    public Dictionary<string, JsonElement>? Extra { get; init; }

    public string Id { get; init; } = string.Empty;
    public string Type { get; init; } = "chat"; // "chat" | "counter" | "command" | "wait" | "moderation" | "sound" | "tts" | "obs_text" | "poll" | "mic_mute"
    public double? WaitDuration { get; init; }
    public string? WaitUnit { get; init; } = "seconds"; // "seconds" | "minutes"
    public string? ChatMessage { get; init; }
    public bool? ChatRandom { get; init; }
    public string? ChatLinesFile { get; init; }
    public string? CounterId { get; init; }
    public string? CounterAction { get; init; } // "increase" | "decrease" | "reset"
    public string? CommandTrigger { get; init; }
    public int? ModerationMaxTargets { get; init; }
    public string? ModerationAction { get; init; } // "smart_timeout" | "timeout" | "ban" | "unban" | "mod" | "unmod" | "vip" | "unvip" | "clear_chat" | "shoutout"
    public string? TargetUser { get; init; }
    public int? DurationSeconds { get; init; }
    public string? Reason { get; init; }
    public string? CommentText { get; init; }

    // Sound Effect
    public string? SoundPath { get; init; }
    public double? SoundVolume { get; init; } = 1.0;

    // Text-To-Speech
    public string? TtsText { get; init; }
    public string? TtsVoice { get; init; }
    public double? TtsRate { get; init; } = 1.0;
    public double? TtsPitch { get; init; } = 1.0;
    public double? TtsVolume { get; init; } = 1.0;

    // OBS Text Output
    public string? FilePath { get; init; }
    public string? FileContent { get; init; }

    // OBS Image Output
    public string? ImagePath { get; init; }
    public string? ImageUrl { get; init; }
    public double? ImageDurationSeconds { get; init; } = 5.0;
    public string? ImagePosition { get; init; } = "center";
    public string? ImageAnimation { get; init; } = "bounce";
    public double? ImageScale { get; init; } = 1.0;
    public double? Scale { get; init; }
    public string? ObsImageDestinationPath { get; init; }
    public string? DestinationPath { get; init; }
    public double? ImageVolume { get; init; } // video files: 0..1
    public bool? ImagePlayFullVideo { get; init; } // video files: play to the end instead of the duration
    public string? ImageSlot { get; init; } // "main" (missing) or the number of its own image source

    // Mini-Game: Timeout Duel
    public string? DuelMode { get; init; } = "random"; // "random" | "ai_trivia"
    public string? DuelOpponent { get; init; } = "{input}";
    public int? DuelTimeoutDuration { get; init; } = 60;
    public int? DuelTimerSeconds { get; init; } = 30;
    public string? DuelLanguage { get; init; } = "auto"; // "auto" | "en" | "ar"
    public string? DuelCategory { get; init; }
    public string? DuelInstructions { get; init; }
    public string? DuelMessageStart { get; init; }
    public string? DuelMessageWin { get; init; }
    public string? DuelMessageTimeout { get; init; }
    public int? DuelChallengerWinChance { get; init; }
    public List<string>? DuelProtectedUsers { get; init; }
    public List<string>? DuelProtectedRoles { get; init; } // "moderator" | "lead_moderator" | "vip" | "subscriber"
    public string? DuelProtectedMessage { get; init; }
    public Dictionary<string, string>? DuelProtectedUserMessages { get; init; } // lowercase login -> reply
    public string? DuelBroadcasterMuteSource { get; init; }
    public string? DuelStreamerWinMessage { get; init; }
    public string? DuelStreamerLoseMessage { get; init; }

    // Live Poll
    public string? PollAction { get; init; } // "start" | "end" | "reset"
    public string? PollQuestion { get; init; }
    public List<string>? PollOptions { get; init; }
    public int? PollDurationSeconds { get; init; }

    // Mute Mic / OBS Source Mute
    public int? MicMuteDurationSeconds { get; init; }
    public string? MicMuteSourceName { get; init; }

    // Run another sequence as a sub-action
    public string? SequenceId { get; init; }
    public bool? WaitForSequence { get; init; } // null/true = wait for it to finish

    // If / Else: branch on the latest mini game or poll result
    public string? IfCondition { get; init; } // "duel_challenger_won" | "duel_opponent_won" | "duel_no_winner" | "poll_winner_is" | "poll_tie" | "poll_no_votes"
    public string? IfOption { get; init; }
    public List<SequenceStep>? IfThen { get; init; }
    public List<SequenceStep>? IfElse { get; init; }

    // OBS Clip: play a clip from another channel (raider / shoutout target) on the browser source
    // (defaults live in the editor; steps of other types leave these null)
    public string? ClipChannel { get; init; }
    public string? ClipSelection { get; init; } // "top" | "random" | "recent"
    public string? ClipPeriod { get; init; } // "week" | "month" | "year" | "all"
    public int? ClipMaxSeconds { get; init; }
    public string? ClipCreateFailMessage { get; init; } // reply when a Create Clip step fails
    public string? ClipTitle { get; init; } // Create Clip: title template
    public string? ClipAnnounceMessage { get; init; } // Create Clip: chat message once the clip exists (null = automatic, empty = none)
    public int? ClipLengthSeconds { get; init; } // Create Clip: 5 to 60
    public bool? ClipHasDelay { get; init; } // Create Clip: include the stream delay
    public bool? ClipUseClipLength { get; init; } // show the whole clip instead of cutting it at ClipMaxSeconds
    public double? ClipVolume { get; init; }
    public string? ClipPosition { get; init; }
    public string? ClipAnimation { get; init; }
    public int? ClipSize { get; init; } // percent of the screen width
    public bool? ClipShowCaption { get; init; }
    public string? ClipCaption { get; init; }
    public bool? ClipWaitForEnd { get; init; }
    public string? ClipSkipCommand { get; init; }
    public string? ClipSkipWho { get; init; }

    // Video request (viewer YouTube links)
    public string? VideoInput { get; init; } // default "{input}"
    public string? VideoApproval { get; init; } // "manual" (default) | "auto"
    public string? VideoLengthMode { get; init; } // "full" | "limit" (default)
    public int? VideoMaxSeconds { get; init; } // 10..600, default 60
    public double? VideoVolume { get; init; } // 0..1, default 0.8
    public string? VideoPosition { get; init; }
    public int? VideoSize { get; init; } // percent of the screen width
    public string? VideoQueuedMessage { get; init; }
    public string? VideoWaitingMessage { get; init; }
    public string? VideoInvalidMessage { get; init; }
    public string? VideoApprovedMessage { get; init; }
    public string? VideoDeniedMessage { get; init; }
    public string? VideoSkipCommand { get; init; } // default "!skip"
    public string? VideoSkipWho { get; init; } // "off" | "everyone" | "mods" | "requester_mods" (default)
    public string? VideoApproveCommand { get; init; } // default "!approve"
    public string? VideoDenyCommand { get; init; } // default "!deny"
}

public sealed record ModerationTargetPayload(string? Target);

/// <summary>Steal VIP: the redeemer (thief) takes the VIP badge from the target.</summary>
public sealed record StealVipPayload(string? Thief, string? Target);

/// <summary>Pin a chat message. No duration = until the stream ends (Twitch allows 30 to 1800 seconds).</summary>
public sealed record PinMessagePayload(string? MessageId, int? DurationSeconds = null);

public sealed record PerksSavePayload(string? Json);
public sealed record ModerationTimeoutPayload(string? Target, int? DurationSeconds = null, string? Reason = null);
public sealed record ModerationSmartTimeoutPayload(string? Target, int? DurationSeconds = null, string? Reason = null);
public sealed record ModerationBanPayload(string? Target, string? Reason = null);
public sealed record ModerationDeleteMessagePayload(string? MessageId);
public sealed record AudioPlaySoundPayload(string? SoundPath, double? Volume = 1.0);
public sealed record AudioMuteMicPayload(int DurationSeconds);
public sealed record AudioSpeakTtsPayload(string? Text, string? VoiceName = null, double? Rate = 1.0, double? Pitch = 1.0, double? Volume = 1.0);
public sealed record OpenFilePayload(string? Filter = null, string? Title = null);
public sealed record ObsConnectPayload(string? Host = null, int? Port = null, string? Password = null, bool? AutoConnect = null);
public sealed record ObsAutoConnectPayload(bool Enabled);
/// <summary>StreamerMic: the source is the streamer's own microphone, so the Windows microphone may stand in for it.</summary>
public sealed record ObsMuteSourcePayload(string SourceName, int DurationSeconds, bool StreamerMic = false);

public sealed record ActionTrigger
{
    public string Id { get; init; } = string.Empty;
    public string Type { get; init; } = "twitch_chat"; // "twitch_raid" | "twitch_chat" | "twitch_channel_points" | "twitch_follow" | "twitch_watch_streak" | "timer"
    public bool Enabled { get; init; } = true;
    public int? MinViewers { get; init; }
    public int? MinStreak { get; init; }
    public string? ChatCommand { get; init; }
    public List<string>? ChatCommands { get; init; } // every chat command of a chat trigger (ChatCommand is the first)
    public string? MatchMode { get; init; } // "exact" | "startsWith" | "contains"
    public string? ChatPermission { get; init; } // chat trigger: "everyone" (default) | "subscriber" | "vip" | "moderator" | "broadcaster"
    public string? RewardId { get; init; }
    public string? RewardTitle { get; init; }
    public int? IntervalMinutes { get; init; } // timer trigger
    public int? MinChatMessages { get; init; } // timer trigger
}

public sealed record TwitchRaidEvent(string FromUserId, string FromUserName, string FromUserLogin, int Viewers);
public sealed record TwitchFollowEvent(string UserId, string UserName, string UserLogin, string FollowedAt);
/// <summary>Twitch says the channel went live (StartedAt is its start time) or offline.</summary>
public sealed record TwitchStreamLiveEvent(bool Live, string? StartedAt);
/// <summary>A gifted sub (one) or a gift bundle ("X gifted 5 subs"). Tier is the Twitch plan id: 1000, 2000 or 3000.</summary>
public sealed record TwitchGiftEvent(string Id, string GifterName, string GifterLogin, bool Anonymous, int Count, string Tier, string? RecipientName, int TotalGifted, string At, string? GifterId = null);

/// <summary>A new sub or a shared resub (USERNOTICE sub / resub). Months is 1 for a new sub.</summary>
public sealed record TwitchSubEvent(string Id, string UserName, string UserLogin, string Tier, bool IsPrime, int Months, string At);

/// <summary>Bits cheered in a chat message.</summary>
public sealed record TwitchCheerEvent(string Id, string UserName, string UserLogin, bool Anonymous, int Bits, string At);

public sealed record TwitchWatchStreakEvent(string UserId, string UserName, string UserLogin, int Streak, string? Message);

public sealed record CommandSequence
{
    public string Id { get; init; } = string.Empty;
    /// <summary>Folder on the Commands page (its name). Null = not in a folder.</summary>
    public string? Folder { get; init; }
    public bool Enabled { get; init; } = true;
    public string Name { get; init; } = string.Empty;
    public string TriggerType { get; init; } = "channel_points"; // "channel_points" | "chat" | "both"
    public string? RewardTitle { get; init; }
    public string? RewardId { get; init; }
    public string? ChatTrigger { get; init; }
    public int CooldownSeconds { get; init; }
    /// <summary>Who sends this command's chat lines: null/"default", "broadcaster", "bot" (the Main bot) or "bot:login".</summary>
    public string? SenderRole { get; init; }
    public List<SequenceStep> Steps { get; init; } = new();
    public List<ActionTrigger> Triggers { get; init; } = new();
}

/// <summary>
/// One complete set of commands. Only one profile is live at a time: its lists are the top-level Counters, AutoReplies,
/// Sequences and Keybinds of settings.json, and the others sit here until they are switched to.
/// </summary>
public sealed record CommandProfile
{
    public string Id { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public List<Counter> Counters { get; init; } = new();
    public List<AutoReply> AutoReplies { get; init; } = new();
    public List<CommandSequence> Sequences { get; init; } = new();
    public List<ActionKeybind> Keybinds { get; init; } = new();
}

/// <summary>What the profile picker needs about one profile.</summary>
public sealed record ProfileSummary(string Id, string Name, int Counters, int Replies, int Sequences, int Keybinds);

public sealed record ProfilesState(IReadOnlyList<ProfileSummary> Profiles, string ActiveId, bool StarterSeeded);

public sealed record ChannelPointsRedemption
{
    public string Id { get; init; } = string.Empty;
    public string RewardId { get; init; } = string.Empty;
    public string RewardTitle { get; init; } = string.Empty;
    public int? RewardCost { get; init; }
    public string UserId { get; init; } = string.Empty;
    public string UserName { get; init; } = string.Empty;
    public string UserLogin { get; init; } = string.Empty;
    public string? UserInput { get; init; }
    public string RedeemedAt { get; init; } = string.Empty;
}

public sealed record TwitchCategory(string Id, string Name, string? BoxArtUrl);

public sealed record TwitchRewardInfo
{
    public string Id { get; init; } = string.Empty;
    public string Title { get; init; } = string.Empty;
    public int Cost { get; init; }
    public string? Prompt { get; init; }
    public bool? UserInputRequired { get; init; }
}

/// <summary>
/// Chat overlay settings, carried verbatim.
///
/// The shape is owned by the UI, which holds the authoritative normalizer,
/// the version migration, and the tests for both. The host never reads an
/// individual field - it only persists the blob and forwards it to the overlay
/// - so mirroring the schema here would buy nothing and guarantee drift: any
/// field the C# record did not know about would be silently dropped on the next
/// save. Extension data round-trips the whole object untouched instead.
/// </summary>
public sealed record ChatOverlaySettings
{
    [JsonExtensionData]
    public Dictionary<string, JsonElement> Values { get; init; } = new();
}

public sealed record ChatOverlayInstance
{
    public string Id { get; init; } = "default";
    public string Name { get; init; } = "Main Overlay";
    public bool IsMain { get; init; } = false;
    public ChatOverlaySettings Settings { get; init; } = new();
}

public sealed record ChatOverlaysSavePayload(ChatOverlayInstance? Overlay);
public sealed record ChatOverlaysDeletePayload(string? Id);
public sealed record ChatOverlaySetPreviewPayload(bool Enabled, List<ChatMessage>? Messages = null, string? OverlayId = null);
public sealed record ChatOverlayReloadPayload(string? OverlayId = null);

/// <summary>
/// One emote occurrence from the IRC <c>emotes</c> tag.
///
/// <para><see cref="Start"/> and <see cref="End"/> are INCLUSIVE code point
/// offsets into the message, not UTF-16 code unit offsets. Consumers must slice
/// by enumerating text elements, or any message containing an astral-plane
/// character before the emote will be cut in the wrong place.</para>
/// </summary>
public sealed record EmoteRange(string Id, int Start, int End);

public sealed record ChatMessage
{
    public string Id { get; init; } = string.Empty;
    public string Username { get; init; } = string.Empty;
    public string? DisplayName { get; init; }
    public string? UserLogin { get; init; }
    public string? UserId { get; init; }
    public string? AvatarUrl { get; init; }
    public bool IsBroadcaster { get; init; }
    public bool IsMod { get; init; }
    public bool IsLeadMod { get; init; }
    public bool IsVip { get; init; }
    public bool IsSubscriber { get; init; }
    public string Message { get; init; } = string.Empty;
    public string Timestamp { get; init; } = string.Empty;
    /// <summary>The chat room this line was delivered to (Twitch's room-id tag).</summary>
    public string? RoomId { get; init; }
    /// <summary>The room the line was originally sent in (Twitch's source-room-id tag; shared chat only).</summary>
    public string? SourceRoomId { get; init; }
    /// <summary>Display name of the other channel, resolved by the host for shared chat markers.</summary>
    public string? SourceChannel { get; init; }
    /// <summary>Profile picture of the other channel in a shared chat session (Twitch shows it before the badges).</summary>
    public string? SourceAvatarUrl { get; init; }
    /// <summary>True when the line came from the other channel's chat in a shared chat session.</summary>
    public bool IsSharedChat { get; init; }
    /// <summary>Twitch's own send time (the tmi-sent-ts tag) in epoch milliseconds, or null when the line had no tag.</summary>
    public long? SentAtMs { get; init; }
    public IReadOnlyList<EmoteRange> Emotes { get; init; } = Array.Empty<EmoteRange>();
    /// <summary>The user's chosen Twitch chat colour, when they have set one.</summary>
    public string? Color { get; init; }
    public string? CustomRewardId { get; init; }
    public bool IsSelf { get; init; }
    /// <summary>Where the line came from: null or "twitch" for Twitch, "tiktok" for TikTok LIVE (display only, never runs commands).</summary>
    public string? Platform { get; init; }
    /// <summary>TikTok event lines: gift, follow, like or join. Null for a normal chat line.</summary>
    public string? EventKind { get; init; }
    /// <summary>How many: gifts in the streak, or likes sent.</summary>
    public int? EventCount { get; init; }
    /// <summary>The gift's name, for gift lines.</summary>
    public string? EventLabel { get; init; }
    /// <summary>The gift's picture, for gift lines.</summary>
    public string? EventImageUrl { get; init; }
}

/// <summary>Where the TikTok LIVE chat reader stands. State is one of the <see cref="TikTokConnectionState"/> values.</summary>
public sealed record TikTokStatus
{
    public string State { get; init; } = TikTokConnectionState.Idle;
    public string Username { get; init; } = string.Empty;
    public string? RoomId { get; init; }
    /// <summary>user-not-found, rate-limited, sign-failed or network.</summary>
    public string? Error { get; init; }
    /// <summary>The technical reason, for the log and a tooltip.</summary>
    public string? Detail { get; init; }
    /// <summary>When the chat connection opened (ISO time), while live.</summary>
    public string? Since { get; init; }
}

public static class TikTokConnectionState
{
    /// <summary>Not connected (no username, or the user pressed Disconnect).</summary>
    public const string Idle = "idle";
    /// <summary>Looking the account up.</summary>
    public const string Checking = "checking";
    /// <summary>The account is not live; checked again every 30 s.</summary>
    public const string Offline = "offline";
    public const string Connecting = "connecting";
    /// <summary>Connected to the LIVE chat.</summary>
    public const string Live = "live";
    /// <summary>Something failed; retried with a growing wait.</summary>
    public const string Error = "error";
}

public sealed record TikTokSettings
{
    /// <summary>The streamer's TikTok @username (without @). Empty = not set up.</summary>
    public string Username { get; init; } = string.Empty;
    /// <summary>Watch the account when the app starts (set by Connect, cleared by Disconnect).</summary>
    public bool Enabled { get; init; }
}

public sealed record TikTokConnectRequest(string? Username);

public enum ChatClearScope
{
    Message,
    User,
    All,
}

/// <summary>A bot account added in the app, as saved in settings.json (its token is in its own vault file).</summary>
public sealed record BotAccount
{
    public string Login { get; init; } = string.Empty;
    /// <summary>Counts on the Top lists and the chatter count. Off by default: a bot is not a viewer.</summary>
    public bool ShowOnLeaderboard { get; init; }
}

/// <summary>
/// Adding a bot account. Phase: "idle", "starting" (asking Twitch for a code), "waiting" (the user types UserCode in the
/// browser), "added" (Login connected) or "failed" (Error: device-failed, login-failed, expired, is-streamer,
/// token-invalid; Detail has Twitch's own words). Cancelling goes back to "idle".
/// </summary>
public sealed record BotAuthState
{
    public string Phase { get; init; } = "idle";
    public string UserCode { get; init; } = string.Empty;
    public string VerificationUri { get; init; } = string.Empty;
    public string Login { get; init; } = string.Empty;
    public string Error { get; init; } = string.Empty;
    public string Detail { get; init; } = string.Empty;
    /// <summary>Added, but the streamer account is not connected yet, so the bot waits to join chat.</summary>
    public bool WaitingForStreamer { get; init; }
}

/// <summary>One bot account as the app shows it.</summary>
public sealed record BotAccountStatus
{
    public string Login { get; init; } = string.Empty;
    public bool Connected { get; init; }
    public bool IsMain { get; init; }
    public bool ShowOnLeaderboard { get; init; }
    /// <summary>The example bot for testing: it sends through the streamer's own connection.</summary>
    public bool Simulated { get; init; }
}

/// <summary>A moderator action that removes messages already on the overlay.</summary>
public sealed record ChatClear(ChatClearScope Scope, string? Id);

public sealed record ConnectionStatus
{
    public bool CoreConnected { get; init; }
    public string CoreVersion { get; init; } = string.Empty;
    public bool TwitchConnected { get; init; }
    public string TwitchChannel { get; init; } = string.Empty;
    public bool AuthRequired { get; init; }
    public bool BotAccountEnabled { get; init; }
    public bool BotConnected { get; init; }
    /// <summary>The Main bot's login: it sends when a command just says "bot".</summary>
    public string BotLogin { get; init; } = string.Empty;
    /// <summary>Every bot account added in the app, Main first.</summary>
    public List<BotAccountStatus> Bots { get; init; } = new();
    /// <summary>Where adding a bot stands (the code to type, or how it ended).</summary>
    public BotAuthState BotAuth { get; init; } = new();
    public string PreferredChatSender { get; init; } = "bot";
    public string ActiveChatSender { get; init; } = "broadcaster";
    public string ActiveChatSenderLogin { get; init; } = string.Empty;
}

public sealed record LogPayload
{
    public string Id { get; init; } = string.Empty;
    public string Timestamp { get; init; } = string.Empty;
    public string Kind { get; init; } = string.Empty;
    public string Message { get; init; } = string.Empty;
    public string? Username { get; init; }
    public int? Count { get; init; }
}

public sealed record VoteOption
{
    public string Id { get; init; } = string.Empty;
    public string Key { get; init; } = string.Empty;
    public string Label { get; init; } = string.Empty;
    public int Votes { get; init; }
    public string? Color { get; init; }
    public string? ImageUrl { get; init; }
}

public sealed record PollState
{
    public string Id { get; init; } = string.Empty;
    public string Title { get; init; } = string.Empty;
    public IReadOnlyList<VoteOption> Options { get; init; } = Array.Empty<VoteOption>();
    public bool IsActive { get; init; }
    public bool IsEnded { get; init; }
    public bool AllowChatVotes { get; init; } = true;
    public bool AllowChangeVote { get; init; } = true;
    public int DurationSeconds { get; init; }
    public long? StartedAt { get; init; }
    public long? EndedAt { get; init; }
    public int TotalVotes { get; init; }
    public IReadOnlyDictionary<string, string> Voters { get; init; } = new Dictionary<string, string>();
}

public sealed record GenerateAiPollPayload(
    string Topic,
    string? Instructions = null,
    int OptionCount = 4,
    string? Language = "en"
);

public sealed record AiPollOptionDto(
    string Label,
    string? ImageUrl = null,
    string? Color = null
);

public sealed record GenerateAiPollResponse(
    bool Ok,
    string? Title = null,
    IReadOnlyList<AiPollOptionDto>? Options = null,
    string? Error = null
);

public sealed record CompressAlertPayload(
    string InputPath,
    string? OutputPath = null,
    double TargetSizeMb = 28.0,
    int? CustomCrf = null,
    int? CustomMaxBitrateK = null,
    bool? LumaKeyEnabled = false,
    string? LumaKeyMode = "dark",
    double? LumaThreshold = 0.15,
    double? LumaTolerance = 0.10,
    double? LumaSoftness = 0.08,
    bool? LumaInvert = false,
    double? LumaChoke = 0.0,
    double? LumaGamma = 1.0,
    double? LumaOpacity = 1.0,
    string? OutputFormat = "webm",
    string? KeyType = "luma",
    string? KeyColor = "#00ff00",
    int? Rotation = 0,
    int? OutputHeight = null
);

public sealed record InspectAlertPayload(
    string InputPath
);

public sealed record OpenFolderPayload(
    string Path
);

public sealed record SetZoomPayload(double Factor);
public sealed record SetBackdropPayload(string? Kind);

public sealed record ChatSendInputPayload(string Message, string? SenderRole = null);

public sealed record AlertTempSettingsPayload(bool KeepTempFiles, string? Directory = null);

public sealed record DiscardTempPayload(string Path);

public sealed record PickFolderPayload(string? Title = null, string? InitialPath = null);

public sealed record SaveDroppedFilePayload(
    string? FileName = null,
    string? FileBase64 = null
);

public sealed record ShowOverlayImagePayload(
    string? ImageUrl = null,
    string? ImagePath = null,
    double DurationSeconds = 5.0,
    string? Position = "center",
    string? Animation = "bounce",
    double? ImageScale = 1.0,
    double? Scale = null,
    string? ObsImageDestinationPath = null,
    string? DestinationPath = null,
    double? ImageVolume = null,
    bool? ImagePlayFullVideo = null,
    string? Slot = null
);

/// <summary>A viewer's YouTube video for the image browser source. MaxSeconds 0 = the whole video.</summary>
public sealed record ShowOverlayVideoPayload(
    string? RequestId = null,
    string? VideoId = null,
    double StartSeconds = 0,
    double MaxSeconds = 60,
    double Volume = 0.8,
    string? Position = "center",
    int Size = 50,
    string? Title = null,
    string? RequestedBy = null
);

public sealed record StopOverlayVideoPayload(string? RequestId = null);

public sealed record VideoGetInfoPayload(string? VideoId = null);

public sealed record ClipRequestLookupPayload(string? Slug = null);

/// <summary>A viewer's requested Twitch clip for the clip request browser source. The host finds the playable file.</summary>
public sealed record ShowClipRequestPayload(
    string? RequestId = null,
    string? ClipId = null,
    string? Title = null,
    string? Channel = null,
    double DurationSeconds = 30,
    double Volume = 0.8,
    string? Position = "center",
    string? Animation = "zoom",
    int Size = 55,
    string? Caption = null,
    string? CaptionPlacement = null,
    string? CaptionBackground = null,
    string? CaptionColor = null,
    int? CaptionOpacity = null,
    string? ThumbnailUrl = null
);

/// <summary>Plays a clip from another channel on the image/clip browser source. The host picks the clip.</summary>
public sealed record ShowOverlayClipPayload(
    string? Channel = null,
    string? Selection = "top",
    string? Period = "month",
    int MaxSeconds = 30,
    bool UseClipLength = false,
    double Volume = 0.7,
    string? Position = "center",
    string? Animation = "zoom",
    int Size = 50,
    bool ShowCaption = true,
    string? Caption = null,
    string? CaptionPlacement = null,
    string? CaptionBackground = null,
    string? CaptionColor = null,
    int? CaptionOpacity = null
);

/// <summary>What a Create Clip step asks for. Everything is optional; Twitch fills in its defaults.</summary>
public sealed record CreateClipPayload(string? Title = null, int? DurationSeconds = null, bool HasDelay = false);

/// <summary>One clip from Helix GET /clips.</summary>
public sealed record TwitchClipInfo(
    string Id,
    string Title,
    double DurationSeconds,
    int ViewCount,
    DateTimeOffset CreatedAt,
    string? CreatorName,
    string? BroadcasterName,
    string? ThumbnailUrl
);

public sealed record GenerateGamingQuestionPayload(
    string? Category = null,
    string? Language = null,
    string? Difficulty = null,
    string? CustomInstructions = null,
    IReadOnlyList<string>? RecentQuestions = null
);

public sealed record GenerateGamingQuestionResponse(
    bool Ok,
    string Question,
    string Answer,
    IReadOnlyList<string> AcceptableAnswers,
    string? Error = null
);
