using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using StreamerHub.Core.Storage;

namespace StreamerHub.Core.Panel;

/// <summary>One row of the published first-chatter board (public Twitch names and counts only).</summary>
public sealed class FirstBoardRow
{
    public string Login { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public int Count { get; init; }
    public string? AvatarUrl { get; init; }
}

public sealed class PanelPublishRequest
{
    public List<FirstBoardRow>? Rows { get; init; }
    public long At { get; init; }
    public bool DryRun { get; init; }
}

public sealed record PanelState(bool HasCode, bool Paired, string? ChannelId, bool? Matches, string? LastPublishAt, string? LastError);

/// <summary>
/// Talks to the First Chatter Extension Backend Service (see extension/worker). The app never holds the Extension
/// secret: it proves it may write this channel's board with a pairing code the streamer pasted into Twitch.
/// The code lives in the Windows secret vault, never in settings JSON.
/// </summary>
public sealed class FirstBoardClient
{
    public const string CodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    public const string DefaultBaseUrl = "https://streamerhub-panel.pages.dev";

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private readonly SecretVault _vault;
    private readonly HttpClient _http;
    private readonly string _baseUrl;
    private string? _lastPublishAt;
    private string? _lastError;

    public FirstBoardClient(SecretVault vault, HttpClient http, string? baseUrl = null)
    {
        _vault = vault;
        _http = http;
        var configured = baseUrl ?? Environment.GetEnvironmentVariable("STREAMERHUB_PANEL_URL") ?? DefaultBaseUrl;
        _baseUrl = configured.TrimEnd('/');
    }

    /// <summary>A 10-character code from an alphabet without I, O, 0 or 1, so it survives being read aloud or typed.</summary>
    public static string GenerateCode(Random random)
    {
        ArgumentNullException.ThrowIfNull(random);
        var chars = new char[10];
        for (var i = 0; i < chars.Length; i++) chars[i] = CodeAlphabet[random.Next(CodeAlphabet.Length)];
        return new string(chars);
    }

    /// <summary>Paired means the Worker acknowledged a channel for this code; a code by itself is not a link.</summary>
    public static bool IsPaired(string? code, string? channelId) => !string.IsNullOrEmpty(code) && !string.IsNullOrEmpty(channelId);

    public PanelState GetState()
    {
        var stored = Load();
        var hasCode = !string.IsNullOrEmpty(stored.Code);
        return new PanelState(hasCode, IsPaired(stored.Code, stored.ChannelId), stored.ChannelId, stored.Matches, _lastPublishAt, _lastError);
    }

    /// <summary>
    /// Creates a fresh code and forgets the previous pairing. The streamer pastes it into the extension's Configure
    /// view. If an old code existed, the Worker is asked to unpublish it so a rotated code stops writing at once.
    /// </summary>
    public async Task<string> CreateCodeAsync(CancellationToken cancellationToken)
    {
        var stored = Load();
        if (!string.IsNullOrEmpty(stored.Code)) await RevokeAsync(stored.Code, cancellationToken).ConfigureAwait(false);
        stored.Code = GenerateCode(Random.Shared);
        stored.ChannelId = null;
        stored.Matches = null;
        Save(stored);
        _lastError = null;
        _lastPublishAt = null;
        return stored.Code;
    }

    public async Task<(bool Ok, string? Error, string? ChannelId)> PublishAsync(
        IReadOnlyList<FirstBoardRow> rows,
        long at,
        bool dryRun,
        string? broadcasterId,
        CancellationToken cancellationToken)
    {
        var stored = Load();
        if (string.IsNullOrEmpty(stored.Code))
        {
            _lastError = "NOT PAIRED";
            return (false, _lastError, null);
        }

        var body = JsonSerializer.Serialize(new { rows, at, dryRun }, JsonOptions);
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{_baseUrl}/publish")
        {
            Content = new StringContent(body, Encoding.UTF8, "application/json"),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", stored.Code);

        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(10));
            using var response = await _http.SendAsync(request, timeout.Token).ConfigureAwait(false);
            if (response.StatusCode == HttpStatusCode.Unauthorized)
            {
                _lastError = "PAIRING EXPIRED";
                return (false, _lastError, null);
            }
            if (!response.IsSuccessStatusCode)
            {
                _lastError = $"PANEL {(int)response.StatusCode}";
                return (false, _lastError, null);
            }

            var text = await response.Content.ReadAsStringAsync(timeout.Token).ConfigureAwait(false);
            var payload = string.IsNullOrWhiteSpace(text) ? null : JsonSerializer.Deserialize<PublishResponse>(text, JsonOptions);
            if (!string.IsNullOrEmpty(payload?.ChannelId))
            {
                stored.ChannelId = payload.ChannelId;
                stored.Matches = string.IsNullOrEmpty(broadcasterId)
                    ? null
                    : string.Equals(payload.ChannelId, broadcasterId, StringComparison.Ordinal);
                Save(stored);
            }
            _lastPublishAt = DateTime.UtcNow.ToString("O");
            _lastError = null;
            return (true, null, payload?.ChannelId ?? stored.ChannelId);
        }
        catch (Exception ex)
        {
            _lastError = ex is OperationCanceledException ? "TIMED OUT" : "PANEL UNREACHABLE";
            return (false, _lastError, null);
        }
    }

    /// <summary>Removes the pairing and the public board. A code the Worker no longer knows counts as success.</summary>
    public async Task<(bool Ok, string? Error)> DisconnectAsync(CancellationToken cancellationToken)
    {
        var stored = Load();
        if (string.IsNullOrEmpty(stored.Code)) return (true, null);

        using var request = new HttpRequestMessage(HttpMethod.Delete, $"{_baseUrl}/board");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", stored.Code);
        try
        {
            using var response = await _http.SendAsync(request, cancellationToken).ConfigureAwait(false);
            if (response.StatusCode == HttpStatusCode.Unauthorized)
            {
                // The code this app holds is no longer paired: do not pretend the board is gone
                _lastError = "PAIRING EXPIRED";
                return (false, _lastError);
            }
            if (!response.IsSuccessStatusCode)
            {
                _lastError = $"PANEL {(int)response.StatusCode}";
                return (false, _lastError);
            }
        }
        catch (Exception ex)
        {
            _lastError = ex is OperationCanceledException ? "TIMED OUT" : "PANEL UNREACHABLE";
            return (false, _lastError);
        }

        _vault.Delete();
        _lastPublishAt = null;
        _lastError = null;
        return (true, null);
    }

    /// <summary>Best-effort "this old code should stop writing" call when a new code replaces it.</summary>
    private async Task RevokeAsync(string code, CancellationToken cancellationToken)
    {
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(5));
            using var request = new HttpRequestMessage(HttpMethod.Delete, $"{_baseUrl}/board");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", code);
            using var response = await _http.SendAsync(request, timeout.Token).ConfigureAwait(false);
        }
        catch
        {
            // unreachable or already revoked: the new code still works when it is pasted
        }
    }

    private sealed class StoredPanel
    {
        public string? Code { get; set; }
        public string? ChannelId { get; set; }
        public bool? Matches { get; set; }
    }

    private sealed class PublishResponse
    {
        public string? ChannelId { get; set; }
    }

    private StoredPanel Load()
    {
        try
        {
            var raw = _vault.Load();
            if (string.IsNullOrWhiteSpace(raw)) return new StoredPanel();
            return JsonSerializer.Deserialize<StoredPanel>(raw, JsonOptions) ?? new StoredPanel();
        }
        catch
        {
            return new StoredPanel();
        }
    }

    private void Save(StoredPanel stored) => _vault.Save(JsonSerializer.Serialize(stored, JsonOptions));
}
