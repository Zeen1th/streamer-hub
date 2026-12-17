using System.Text.Json;
using System.Text.RegularExpressions;
using StreamerHub.Core.Rpc;

namespace StreamerHub.Core.Twitch;

/// <summary>
/// One clip looked up by its slug, for viewer clip requests. Pure parsing of Helix <c>GET /clips?id=</c>, so it can
/// be tested without Twitch. A deleted or unknown clip comes back as an empty <c>data</c> list.
/// </summary>
public static partial class ClipLookup
{
    /// <summary>Old slugs are CamelCase words, newer ones add "-" and a random tail.</summary>
    public static bool IsValidSlug(string? slug) => !string.IsNullOrWhiteSpace(slug) && Slug().IsMatch(slug);

    /// <summary>The first clip in a Helix clips response and its channel id, or (null, null) when there is none.</summary>
    public static (TwitchClipInfo? Clip, string? BroadcasterId) ParseFirst(string json)
    {
        using var document = JsonDocument.Parse(json);
        if (!document.RootElement.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Array) return (null, null);
        foreach (var clip in data.EnumerateArray())
        {
            var id = Read(clip, "id");
            if (string.IsNullOrWhiteSpace(id)) continue;
            var info = new TwitchClipInfo(
                id,
                Read(clip, "title") ?? string.Empty,
                clip.TryGetProperty("duration", out var duration) && duration.TryGetDouble(out var seconds) ? seconds : 0,
                clip.TryGetProperty("view_count", out var views) && views.TryGetInt32(out var count) ? count : 0,
                DateTimeOffset.TryParse(Read(clip, "created_at"), out var at) ? at : DateTimeOffset.MinValue,
                Read(clip, "creator_name"),
                Read(clip, "broadcaster_name"),
                Read(clip, "thumbnail_url"));
            return (info, Read(clip, "broadcaster_id"));
        }
        return (null, null);
    }

    private static string? Read(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    [GeneratedRegex("^[A-Za-z0-9][A-Za-z0-9_-]{2,99}$")]
    private static partial Regex Slug();
}
