using System.Text;
using System.Text.Json;

namespace StreamerHub.Core.Storage;

/// <summary>
/// The host's copy of the page's stream perks (timed VIPs and this stream's first chatter), so they survive a restart
/// and a cleared web view. stream-perks.json sits next to settings.json, written through a temp file, with a .bak of
/// the previous copy. The page owns the format; the host only checks that it is a JSON object of sensible size.
/// </summary>
public sealed class PerksStore
{
    public const int MaxBytes = 512 * 1024;

    private readonly string _dir;
    private readonly string _filePath;
    private readonly string _bakPath;
    private readonly object _lock = new();

    public PerksStore(string directory)
    {
        _dir = directory;
        _filePath = Path.Combine(directory, "stream-perks.json");
        _bakPath = _filePath + ".bak";
    }

    public bool Save(string? json, out string? error)
    {
        error = null;
        if (string.IsNullOrWhiteSpace(json)) { error = "EMPTY"; return false; }
        if (Encoding.UTF8.GetByteCount(json) > MaxBytes) { error = "TOO LARGE"; return false; }
        if (!IsJsonObject(json)) { error = "INVALID"; return false; }
        lock (_lock)
        {
            try
            {
                Directory.CreateDirectory(_dir);
                var tmp = _filePath + ".tmp";
                File.WriteAllText(tmp, json, new UTF8Encoding(false));
                if (File.Exists(_filePath) && IsJsonObject(SafeRead(_filePath))) File.Copy(_filePath, _bakPath, overwrite: true);
                File.Move(tmp, _filePath, overwrite: true);
                return true;
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return false;
            }
        }
    }

    /// <summary>The saved JSON, the .bak when the main file is damaged, or null.</summary>
    public string? Load()
    {
        lock (_lock)
        {
            var main = SafeRead(_filePath);
            if (IsJsonObject(main)) return main;
            var bak = SafeRead(_bakPath);
            return IsJsonObject(bak) ? bak : null;
        }
    }

    private static string? SafeRead(string path)
    {
        try { return File.Exists(path) ? File.ReadAllText(path) : null; }
        catch { return null; }
    }

    private static bool IsJsonObject(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return false;
        try
        {
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.ValueKind == JsonValueKind.Object;
        }
        catch
        {
            return false;
        }
    }
}
