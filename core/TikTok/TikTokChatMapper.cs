using System.Globalization;
using StreamerHub.Core.Rpc;

namespace StreamerHub.Core.TikTok;

/// <summary>
/// Turns TikTok LIVE events into the app's chat lines (<see cref="ChatMessage"/> with Platform = "tiktok"),
/// so they flow through the same overlay and dock as Twitch chat. Pure, so it is unit tested.
/// </summary>
public sealed class TikTokChatMapper
{
    public const string Platform = "tiktok";
    private static readonly TimeSpan LikeWindow = TimeSpan.FromSeconds(30);
    private readonly Dictionary<string, DateTimeOffset> _lastLike = new(StringComparer.Ordinal);

    /// <summary>The chat line for this event, or null when it should not be shown (a gift streak still running, a like too soon after the last one from the same viewer).</summary>
    public ChatMessage? Map(TikTokLiveEvent ev, DateTimeOffset now)
    {
        if (ev.Kind == TikTokEventKind.StreamEnded) return null;
        if (ev.Kind == TikTokEventKind.Gift && ev.StreakRunning) return null;
        if (ev.Kind == TikTokEventKind.Like && !AllowLike(ev.User, now)) return null;
        return ToChatMessage(ev, now);
    }

    public static ChatMessage ToChatMessage(TikTokLiveEvent ev, DateTimeOffset now)
    {
        var user = ev.User;
        var login = string.IsNullOrWhiteSpace(user.UniqueId) ? user.Id : user.UniqueId;
        var name = string.IsNullOrWhiteSpace(user.Nickname) ? login : user.Nickname.Trim();
        var sentAt = ToTime(ev.CreateTimeMs, now);
        var id = string.IsNullOrEmpty(ev.MessageId) || ev.MessageId == "0"
            ? "tt-" + Guid.NewGuid().ToString("N")
            : "tt-" + ev.MessageId;
        var kind = ev.Kind switch
        {
            TikTokEventKind.Gift => "gift",
            TikTokEventKind.Follow => "follow",
            TikTokEventKind.Like => "like",
            TikTokEventKind.Join => "join",
            _ => null,
        };
        return new ChatMessage
        {
            Id = id,
            Platform = Platform,
            Username = string.IsNullOrWhiteSpace(name) ? "tiktok" : name,
            DisplayName = name,
            UserLogin = login,
            // Prefixed so a TikTok id can never match a Twitch user id (profiles, moderation, chatter lists)
            UserId = string.IsNullOrEmpty(user.Id) ? null : "tiktok:" + user.Id,
            AvatarUrl = user.AvatarUrl,
            IsBroadcaster = user.Identity.IsAnchor,
            IsMod = user.Identity.IsModerator,
            IsSubscriber = user.Identity.IsSubscriber,
            Message = kind is null ? ev.Text : FallbackText(ev),
            Timestamp = sentAt.ToString("o", CultureInfo.InvariantCulture),
            SentAtMs = sentAt.ToUnixTimeMilliseconds(),
            EventKind = kind,
            EventCount = ev.Kind is TikTokEventKind.Gift or TikTokEventKind.Like ? ev.Count : null,
            EventLabel = ev.Kind == TikTokEventKind.Gift && ev.GiftName.Length > 0 ? ev.GiftName : null,
            EventImageUrl = ev.Kind == TikTokEventKind.Gift ? ev.GiftImageUrl : null,
        };
    }

    /// <summary>TikTok sends create times in milliseconds (older payloads in seconds); a missing or wild value becomes now.</summary>
    public static DateTimeOffset ToTime(long createTime, DateTimeOffset now)
    {
        if (createTime <= 0) return now;
        var ms = createTime < 100_000_000_000 ? createTime * 1000 : createTime;
        DateTimeOffset at;
        try { at = DateTimeOffset.FromUnixTimeMilliseconds(ms); }
        catch (ArgumentOutOfRangeException) { return now; }
        // A clock far off (more than a day either way) is not trusted for ordering
        return Math.Abs((at - now).TotalHours) > 24 ? now : at;
    }

    /// <summary>English text kept in Message for pages that do not know the event fields; the overlay shows its own translated line.</summary>
    private static string FallbackText(TikTokLiveEvent ev) => ev.Kind switch
    {
        TikTokEventKind.Gift => $"sent {(ev.GiftName.Length > 0 ? ev.GiftName : "a gift")}{(ev.Count > 1 ? " x" + ev.Count.ToString(CultureInfo.InvariantCulture) : string.Empty)}",
        TikTokEventKind.Follow => "followed",
        TikTokEventKind.Like => $"sent {ev.Count.ToString(CultureInfo.InvariantCulture)} likes",
        TikTokEventKind.Join => "joined",
        _ => ev.Text,
    };

    private bool AllowLike(TikTokUser user, DateTimeOffset now)
    {
        var key = string.IsNullOrEmpty(user.Id) ? user.UniqueId : user.Id;
        if (string.IsNullOrEmpty(key)) return true;
        if (_lastLike.TryGetValue(key, out var last) && now - last < LikeWindow) return false;
        _lastLike[key] = now;
        if (_lastLike.Count > 5000)
        {
            foreach (var stale in _lastLike.Where(p => now - p.Value > LikeWindow).Select(p => p.Key).ToList()) _lastLike.Remove(stale);
        }
        return true;
    }
}
