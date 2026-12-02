using System.Text.Json;

namespace StreamerHub.Core.Twitch;

/// <summary>
/// Remembers who carries the Lead Moderator badge, saved on disk. Twitch has no API that says who is a lead mod, so
/// the app learns it from chat badges. Without this file a lead mod who has not chatted since the app started would
/// lose Lead for good when a reward times out every mod at once.
/// </summary>
public sealed class KnownLeadModsStore
{
    private readonly string _path;
    private readonly object _lock = new();
    private readonly HashSet<string> _keys = new(StringComparer.OrdinalIgnoreCase);

    public KnownLeadModsStore(string path)
    {
        _path = path;
        try
        {
            if (File.Exists(_path))
            {
                var saved = JsonSerializer.Deserialize<List<string>>(File.ReadAllText(_path));
                if (saved != null) foreach (var key in saved) if (!string.IsNullOrWhiteSpace(key)) _keys.Add(key.Trim());
            }
        }
        catch
        {
            // A broken file only means lead mods are learned again from chat
        }
    }

    public bool Contains(string? userId, string? login)
    {
        lock (_lock)
        {
            return (!string.IsNullOrWhiteSpace(userId) && _keys.Contains(userId.Trim()))
                || (!string.IsNullOrWhiteSpace(login) && _keys.Contains(login.Trim()));
        }
    }

    /// <summary>Records what a chat badge (or a successful give-back) says about this person.</summary>
    public void Set(string? userId, string? login, bool isLeadMod)
    {
        lock (_lock)
        {
            var changed = false;
            foreach (var key in new[] { userId, login })
            {
                if (string.IsNullOrWhiteSpace(key)) continue;
                changed |= isLeadMod ? _keys.Add(key.Trim()) : _keys.Remove(key.Trim());
            }
            if (changed) Save();
        }
    }

    private void Save()
    {
        try
        {
            var dir = Path.GetDirectoryName(_path);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            var temp = _path + ".tmp";
            File.WriteAllText(temp, JsonSerializer.Serialize(_keys.OrderBy(k => k, StringComparer.OrdinalIgnoreCase).ToList()));
            File.Move(temp, _path, overwrite: true);
        }
        catch
        {
            // Not saving only means relearning from chat next time
        }
    }
}
