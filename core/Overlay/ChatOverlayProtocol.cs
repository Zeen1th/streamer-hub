using StreamerHub.Core.Rpc;

namespace StreamerHub.Core.Overlay;

public static class ChatOverlayProtocol
{
    public const int Version = 1;

    public static string Hello(ChatOverlaySettings settings, bool connected) =>
        Serialize("hello", new { settings, connected });

    public static string ChatMessage(ChatMessage message) =>
        Serialize("chat-message", message, message.Id);

    public static string Settings(ChatOverlaySettings settings) =>
        Serialize("settings", settings);

    /// <summary>
    /// The app version, sent first to every overlay page. A page loaded before an update keeps running its old
    /// code after the app restarts (the socket just reconnects), so a page whose own build differs reloads itself.
    /// </summary>
    public static string AppVersion(string version) =>
        Serialize("app-version", new { version });

    public static string Connected() => Serialize("connected", new { connected = true });

    public static string Disconnected() => Serialize("disconnected", new { connected = false });

    /// <summary>Which chats are connected (Twitch, TikTok LIVE) and the app's language, for the platform icons and TikTok event lines.</summary>
    public static string Platforms(bool twitch, bool tiktok, string lang) =>
        Serialize("platforms", new { twitch, tiktok, lang });

    /// <summary>
    /// A resolved user profile, sent after the message it belongs to.
    ///
    /// Profile lookups are asynchronous, so a viewer's first message is
    /// published before their avatar is known. The overlay patches the avatar
    /// onto messages already on screen when this arrives, rather than chat
    /// waiting on a Helix round trip.
    /// </summary>
    public static string Profile(string userId, string? avatarUrl, string? color) =>
        Serialize("profile", new { userId, avatarUrl, color });

    /// <summary>A moderator removing one message, one user's messages, or all of them.</summary>
    public static string Clear(ChatClear clear) =>
        Serialize("clear", new { scope = ScopeName(clear.Scope), id = clear.Id });

    /// <summary>Third-party emote name to URL maps, keyed by provider.</summary>
    public static string Emotes(IReadOnlyDictionary<string, IReadOnlyDictionary<string, string>> providers) =>
        Serialize("emotes", new { providers });

    /// <summary>Instructs connected overlay browser sources to reload/refresh the page.</summary>
    public static string Reload() =>
        Serialize("reload", new { });

    /// <summary>Sends sample/preview messages to display on the overlay while editing.</summary>
    public static string Preview(bool enabled, IReadOnlyList<ChatMessage>? sampleMessages = null) =>
        Serialize("preview", new { enabled, messages = sampleMessages ?? Array.Empty<ChatMessage>() });

    public static string VoteState(PollState state) =>
        Serialize("vote-state", state);

    /// <summary>A gifted sub (or bundle) for the top strip of the streamer's chat dock.</summary>
    public static string Gift(TwitchGiftEvent gift) =>
        Serialize("gift", gift);

    /// <summary>A short status line for the streamer's chat dock (result of a slash command, etc.).</summary>
    public static string Notice(string message, bool ok) =>
        Serialize("notice", new { message, ok });

    public static string ShowImage(object payload) =>
        Serialize("show-image", payload);

    public static string ShowClip(object payload) =>
        Serialize("show-clip", payload);

    public static string HideImage() =>
        Serialize("hide-image", new { });

    /// <summary>A viewer's YouTube video request for the image browser source.</summary>
    public static string ShowVideo(object payload) =>
        Serialize("show-video", payload);

    public static string StopVideo(string? requestId) =>
        Serialize("stop-video", new { requestId });

    /// <summary>A viewer's Twitch clip request for the clip request browser source.</summary>
    public static string ShowClipRequest(object payload) =>
        Serialize("show-clip-request", payload);

    public static string StopClipRequest(string? requestId) =>
        Serialize("stop-clip-request", new { requestId });

    private static string ScopeName(ChatClearScope scope) => scope switch
    {
        ChatClearScope.Message => "message",
        ChatClearScope.User => "user",
        _ => "all",
    };

    private static string Serialize(string kind, object payload, string? id = null) =>
        Json.Serialize(new
        {
            v = Version,
            id = string.IsNullOrWhiteSpace(id) ? $"overlay-{Guid.NewGuid():N}" : id,
            kind,
            payload,
        });
}
