using System.Text.Json;
using StreamerHub.Core.Rpc;
using StreamerHub.Core.TikTok;

namespace StreamerHub.Core.Host;

/// <summary>
/// TikTok LIVE chat: read-only lines shown next to Twitch chat in the overlay and the chat dock.
/// They go out on their own event (<see cref="Events.TikTokChatMessage"/>), never on the Twitch chat event,
/// so nothing a TikTok viewer types can run commands, counters, sequences, votes or stats.
/// </summary>
public sealed partial class HostController
{
    private readonly TikTokLiveClient _tiktok = new(clientVersion: typeof(HostController).Assembly.GetName().Version?.ToString(3));
    private readonly TikTokChatMapper _tiktokMapper = new();
    private readonly object _tiktokRelayLock = new();
    private DateTime _tiktokWindow = DateTime.MinValue;
    private int _tiktokBurst;
    private int _tiktokDropped;

    private void WireTikTok()
    {
        _tiktok.LogMessage += message => Log("system", message);
        _tiktok.StatusChanged += status =>
        {
            PostEvent(Events.TikTokStatusChanged, status);
            _ = PublishTikTokPlatformsAsync();
        };
        _ = PublishTikTokPlatformsAsync();
        _tiktok.EventReceived += ev =>
        {
            ChatMessage? line;
            lock (_tiktokRelayLock) line = _tiktokMapper.Map(ev, DateTimeOffset.UtcNow);
            if (line is null || !AllowTikTokRelay()) return;
            PostEvent(Events.TikTokChatMessage, line);
            _ = PublishChatOverlayMessageAsync(line);
        };

        _dispatcher.Register(Channels.TikTokGetStatus, (_, _) => Task.FromResult<object?>(TikTokStatePayload()));
        _dispatcher.Register(Channels.TikTokConnect, (payload, _) =>
        {
            TikTokConnectRequest? request = null;
            if (payload.HasValue && payload.Value.ValueKind == JsonValueKind.Object)
            {
                try { request = Json.Deserialize<TikTokConnectRequest>(payload.Value); } catch (JsonException) { }
            }
            var username = TikTokLiveClient.NormalizeUsername(request?.Username);
            if (username.Length == 0) return Task.FromResult<object?>(new { ok = false, error = "invalid-username" });
            _settings.SetTikTok(new TikTokSettings { Username = username, Enabled = true });
            Log("system", $"TikTok LIVE: watching @{username} (read-only).");
            _tiktok.Start(username);
            return Task.FromResult<object?>(new { ok = true, username });
        });
        _dispatcher.Register(Channels.TikTokDisconnect, (_, _) =>
        {
            var current = _settings.TikTok;
            _settings.SetTikTok(current with { Enabled = false });
            _tiktok.Stop();
            Log("system", "TikTok LIVE: disconnected.");
            return Task.FromResult<object?>(new { ok = true });
        });
    }

    /// <summary>Tells the OBS overlay and dock whether TikTok is connected (auto platform icons) and the app language (TikTok event lines).</summary>
    private async Task PublishTikTokPlatformsAsync()
    {
        try
        {
            await _chatOverlay.SetPlatformsAsync(_tiktok.Status.State == TikTokConnectionState.Live, Lang, _shutdown).ConfigureAwait(false);
        }
        catch
        {
        }
    }

    private object TikTokStatePayload()
    {
        var settings = _settings.TikTok;
        var status = _tiktok.Status;
        return new
        {
            username = settings.Username,
            enabled = settings.Enabled,
            status = status.State == TikTokConnectionState.Idle && settings.Enabled ? status with { Username = settings.Username } : status,
        };
    }

    private void StartTikTokFromSettings()
    {
        var settings = _settings.TikTok;
        if (settings.Enabled && !string.IsNullOrWhiteSpace(settings.Username)) _tiktok.Start(settings.Username);
    }

    /// <summary>At most 25 TikTok lines a second (a big LIVE can send far more); separate from the Twitch limit so TikTok never crowds Twitch out.</summary>
    private bool AllowTikTokRelay()
    {
        lock (_tiktokRelayLock)
        {
            var now = DateTime.UtcNow;
            if ((now - _tiktokWindow).TotalSeconds >= 1)
            {
                if (_tiktokDropped > 0) Log("system", $"TikTok LIVE: chat is very fast, {_tiktokDropped} lines were skipped in the last second.", emitEvent: false);
                _tiktokWindow = now;
                _tiktokBurst = 0;
                _tiktokDropped = 0;
            }
            if (_tiktokBurst++ < 25) return true;
            _tiktokDropped++;
            return false;
        }
    }
}
