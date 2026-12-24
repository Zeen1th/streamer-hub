using System.Net;
using System.Net.Http.Headers;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using StreamerHub.Core.Rpc;

namespace StreamerHub.Core.Twitch;

/// <summary>
/// Connects to Twitch EventSub WebSocket (wss://eventsub.wss.twitch.tv/ws)
/// to receive channel points redemptions in real-time without requiring chat input.
/// </summary>
public sealed class TwitchEventSubClient : IAsyncDisposable
{
    private static readonly Uri EventSubWsUri = new("wss://eventsub.wss.twitch.tv/ws");
    private static readonly HttpClient Http = new();

    private ClientWebSocket? _ws;
    private CancellationTokenSource? _cts;
    private Task? _listenTask;
    private string? _accessToken;
    private string? _broadcasterUserId;
    private bool _disposed;
    private readonly object _lock = new();

    public bool IsConnected => _ws?.State == WebSocketState.Open;

    public event Action<ChannelPointsRedemption>? ChannelPointsRedeemed;
    public event Action<string>? ChannelTitleUpdated;
    public event Action<TwitchRaidEvent>? RaidReceived;
    public event Action<TwitchFollowEvent>? FollowReceived;
    public event Action<TwitchStreamLiveEvent>? StreamLiveChanged;
    public event Action<string>? LogMessage;

    /// <summary>The streamer's saved access token right now; read on every (re)connect so a refreshed token is used.</summary>
    public Func<string?>? CurrentToken { get; set; }

    /// <summary>Called with the token Twitch refused; returns a fresh one, or null when refreshing failed.</summary>
    public Func<string, Task<string?>>? TokenRefreshRequested { get; set; }

    /// <summary>
    /// How long the socket may stay silent before it counts as dead. Twitch sends a keepalive every
    /// keepalive_timeout_seconds (10 by default) when nothing else happens; a few seconds of slack covers lag.
    /// Before the welcome message arrives, a longer wait is allowed.
    /// </summary>
    private TimeSpan _silenceLimit = TimeSpan.FromSeconds(30);
    private volatile bool _subscribed;
    /// <summary>A refresh already failed on this connection: the other subscriptions do not ask again.</summary>
    private bool _refreshFailed;

    public void Connect(string accessToken, string broadcasterUserId)
    {
        lock (_lock)
        {
            if (_disposed) return;
            DisconnectInternal();

            _accessToken = accessToken;
            _broadcasterUserId = broadcasterUserId;
            _cts = new CancellationTokenSource();
            _listenTask = Task.Run(() => RunAsync(_cts.Token));
        }
    }

    public void Disconnect()
    {
        lock (_lock)
        {
            DisconnectInternal();
        }
    }

    private void DisconnectInternal()
    {
        try
        {
            _cts?.Cancel();
            _cts?.Dispose();
            _cts = null;
        }
        catch { }

        try
        {
            _ws?.Dispose();
            _ws = null;
        }
        catch { }
    }

    private async Task RunAsync(CancellationToken ct)
    {
        var backoffMs = 1000;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                using var ws = new ClientWebSocket();
                _ws = ws;
                Log("Twitch EventSub connecting...");
                await ws.ConnectAsync(EventSubWsUri, ct).ConfigureAwait(false);
                Log("Twitch EventSub WebSocket connected.");
                _subscribed = false;

                _silenceLimit = TimeSpan.FromSeconds(30);
                var buffer = new byte[16384];
                var ms = new MemoryStream();

                while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
                {
                    ms.SetLength(0);
                    WebSocketReceiveResult result;
                    do
                    {
                        result = await ReceiveWithinAsync(ws, buffer, ct).ConfigureAwait(false);
                        if (result.MessageType == WebSocketMessageType.Close)
                        {
                            await ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "Closing", ct).ConfigureAwait(false);
                            break;
                        }
                        ms.Write(buffer, 0, result.Count);
                    } while (!result.EndOfMessage);

                    if (result.MessageType == WebSocketMessageType.Close) break;

                    var json = Encoding.UTF8.GetString(ms.ToArray());
                    await HandleMessageAsync(json, ct).ConfigureAwait(false);
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                Log($"Twitch EventSub error: {ex.Message}");
            }

            // Only a connection that got events going resets the wait; one Twitch closed for having no subscription
            // (refused token) backs off instead of retrying every few seconds
            if (_subscribed) backoffMs = 1000;
            if (!ct.IsCancellationRequested)
            {
                try
                {
                    await Task.Delay(backoffMs, ct).ConfigureAwait(false);
                    backoffMs = Math.Min(backoffMs * 2, 30000);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }
        }
    }

    /// <summary>
    /// One receive that gives up when the socket stays silent past the keepalive window. A connection that died
    /// without closing (sleep, Wi-Fi change, router) would otherwise wait forever while looking connected.
    /// </summary>
    private async Task<WebSocketReceiveResult> ReceiveWithinAsync(ClientWebSocket ws, byte[] buffer, CancellationToken ct)
    {
        using var silence = CancellationTokenSource.CreateLinkedTokenSource(ct);
        silence.CancelAfter(_silenceLimit);
        try
        {
            return await ws.ReceiveAsync(new ArraySegment<byte>(buffer), silence.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new TimeoutException($"no keepalive from Twitch for {(int)_silenceLimit.TotalSeconds}s, reconnecting");
        }
    }

    private void ReadKeepalive(JsonElement session)
    {
        var seconds = session.TryGetProperty("keepalive_timeout_seconds", out var k) && k.TryGetInt32(out var v) ? v : 10;
        _silenceLimit = TimeSpan.FromSeconds(Math.Clamp(seconds, 10, 600) + 10);
    }

    /// <summary>One message from Twitch. Public so the tests can feed it the documented samples.</summary>
    public async Task HandleMessageAsync(string json, CancellationToken ct)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            if (!root.TryGetProperty("metadata", out var metadata)) return;
            var messageType = metadata.TryGetProperty("message_type", out var typeProp) ? typeProp.GetString() : null;

            if (messageType == "session_welcome")
            {
                if (root.TryGetProperty("payload", out var payload) &&
                    payload.TryGetProperty("session", out var session) &&
                    session.TryGetProperty("id", out var sessionIdProp))
                {
                    var sessionId = sessionIdProp.GetString();
                    if (!string.IsNullOrWhiteSpace(sessionId))
                    {
                        Log($"Twitch EventSub session welcome received. SessionId: {sessionId}");
                        ReadKeepalive(session);
                        _refreshFailed = false;
                        // The saved token may have been refreshed since Connect (by chat or a Helix call)
                        var current = CurrentToken?.Invoke();
                        if (!string.IsNullOrWhiteSpace(current)) _accessToken = current;
                        var id = _broadcasterUserId;
                        await SubscribeAsync(sessionId, "channel.channel_points_custom_reward_redemption.add", "1", new { broadcaster_user_id = id }, "Channel Points redemptions", ct).ConfigureAwait(false);
                        await SubscribeAsync(sessionId, "channel.update", "2", new { broadcaster_user_id = id }, "channel update events", ct).ConfigureAwait(false);
                        await SubscribeAsync(sessionId, "channel.raid", "1", new { to_broadcaster_user_id = id }, "channel raid events", ct).ConfigureAwait(false);
                        await SubscribeAsync(sessionId, "stream.online", "1", new { broadcaster_user_id = id }, "stream start events", ct).ConfigureAwait(false);
                        await SubscribeAsync(sessionId, "stream.offline", "1", new { broadcaster_user_id = id }, "stream end events", ct).ConfigureAwait(false);
                        await SubscribeAsync(sessionId, "channel.follow", "2", new { broadcaster_user_id = id, moderator_user_id = id }, "channel follow events", ct).ConfigureAwait(false);
                    }
                }
            }
            else if (messageType == "notification")
            {
                // Twitch puts the type in metadata.subscription_type (and again in payload.subscription.type)
                var subType = metadata.TryGetProperty("subscription_type", out var st) ? st.GetString() : null;

                if (root.TryGetProperty("payload", out var payload) &&
                    payload.TryGetProperty("event", out var ev))
                {
                    if (string.Equals(subType, "channel.raid", StringComparison.OrdinalIgnoreCase))
                    {
                        var fromUserId = ev.TryGetProperty("from_broadcaster_user_id", out var fId) ? fId.GetString() ?? string.Empty : string.Empty;
                        var fromUserName = ev.TryGetProperty("from_broadcaster_user_name", out var fName) ? fName.GetString() ?? string.Empty : string.Empty;
                        var fromUserLogin = ev.TryGetProperty("from_broadcaster_user_login", out var fLogin) ? fLogin.GetString() ?? string.Empty : string.Empty;
                        var viewers = ev.TryGetProperty("viewers", out var v) && v.TryGetInt32(out var count) ? count : 0;

                        var raid = new TwitchRaidEvent(fromUserId, fromUserName, fromUserLogin, viewers);
                        Log($"Twitch EventSub Raid: {fromUserName} raided with {viewers} viewers!");
                        RaidReceived?.Invoke(raid);
                    }
                    else if (string.Equals(subType, "channel.update", StringComparison.OrdinalIgnoreCase))
                    {
                        if (ev.TryGetProperty("title", out var titleProp))
                        {
                            var updatedTitle = titleProp.GetString() ?? string.Empty;
                            Log($"Twitch Channel Title Updated: \"{updatedTitle}\"");
                            ChannelTitleUpdated?.Invoke(updatedTitle);
                        }
                    }
                    else if (string.Equals(subType, "channel.follow", StringComparison.OrdinalIgnoreCase))
                    {
                        var userId = ev.TryGetProperty("user_id", out var uId) ? uId.GetString() ?? string.Empty : string.Empty;
                        var userName = ev.TryGetProperty("user_name", out var uName) ? uName.GetString() ?? string.Empty : string.Empty;
                        var userLogin = ev.TryGetProperty("user_login", out var uLogin) ? uLogin.GetString() ?? string.Empty : string.Empty;
                        var followedAt = ev.TryGetProperty("followed_at", out var fAt) ? fAt.GetString() ?? DateTime.UtcNow.ToString("O") : DateTime.UtcNow.ToString("O");

                        var follow = new TwitchFollowEvent(userId, userName, userLogin, followedAt);
                        Log($"Twitch EventSub Follow: {userName} followed!");
                        FollowReceived?.Invoke(follow);
                    }
                    else if (string.Equals(subType, "stream.online", StringComparison.OrdinalIgnoreCase))
                    {
                        StreamLiveChanged?.Invoke(new TwitchStreamLiveEvent(true, ev.TryGetProperty("started_at", out var started) ? started.GetString() : null));
                    }
                    else if (string.Equals(subType, "stream.offline", StringComparison.OrdinalIgnoreCase))
                    {
                        StreamLiveChanged?.Invoke(new TwitchStreamLiveEvent(false, null));
                    }
                    else if (string.Equals(subType, "channel.channel_points_custom_reward_redemption.add", StringComparison.OrdinalIgnoreCase))
                    {
                        var redemptionId = ev.TryGetProperty("id", out var idProp) ? idProp.GetString() ?? Guid.NewGuid().ToString() : Guid.NewGuid().ToString();
                        var reward = ev.TryGetProperty("reward", out var r) ? r : default;
                        var rewardId = reward.ValueKind != JsonValueKind.Undefined && reward.TryGetProperty("id", out var rId) ? rId.GetString() ?? string.Empty : string.Empty;
                        var rewardTitle = reward.ValueKind != JsonValueKind.Undefined && reward.TryGetProperty("title", out var rTitle) ? rTitle.GetString() ?? string.Empty : string.Empty;
                        var rewardCost = reward.ValueKind != JsonValueKind.Undefined && reward.TryGetProperty("cost", out var rCost) && rCost.TryGetInt32(out var c) ? c : (int?)null;

                        var userId = ev.TryGetProperty("user_id", out var uId) ? uId.GetString() ?? string.Empty : string.Empty;
                        var userName = ev.TryGetProperty("user_name", out var uName) ? uName.GetString() ?? string.Empty : string.Empty;
                        var userLogin = ev.TryGetProperty("user_login", out var uLogin) ? uLogin.GetString() ?? string.Empty : string.Empty;
                        var userInput = ev.TryGetProperty("user_input", out var uInput) ? uInput.GetString() : null;
                        var redeemedAt = ev.TryGetProperty("redeemed_at", out var rAt) ? rAt.GetString() ?? DateTime.UtcNow.ToString("O") : DateTime.UtcNow.ToString("O");

                        var redemption = new ChannelPointsRedemption
                        {
                            Id = redemptionId,
                            RewardId = rewardId,
                            RewardTitle = rewardTitle,
                            RewardCost = rewardCost,
                            UserId = userId,
                            UserName = userName,
                            UserLogin = userLogin,
                            UserInput = userInput,
                            RedeemedAt = redeemedAt,
                        };

                        var title = !string.IsNullOrWhiteSpace(rewardTitle) ? rewardTitle : (!string.IsNullOrWhiteSpace(rewardId) ? $"Reward {rewardId}" : "Custom Reward");
                        Log($"Channel Points Redemption: {userName} redeemed '{title}'");
                        ChannelPointsRedeemed?.Invoke(redemption);
                    }
                }
            }
        }
        catch (Exception ex)
        {
            Log($"Twitch EventSub message parse error: {ex.Message}");
        }
    }

    /// <summary>
    /// Subscribes this session to one event type. On a 401 the token is refreshed once and the call retried, so an
    /// access token that expired while the app ran (they last about four hours) does not leave events dead.
    /// </summary>
    private async Task<bool> SubscribeAsync(string sessionId, string type, string version, object condition, string label, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(_accessToken) || string.IsNullOrWhiteSpace(_broadcasterUserId)) return false;

        try
        {
            var body = JsonSerializer.Serialize(new
            {
                type,
                version,
                condition,
                transport = new { method = "websocket", session_id = sessionId },
            });

            for (var attempt = 0; ; attempt++)
            {
                var token = _accessToken;
                using var request = new HttpRequestMessage(HttpMethod.Post, "https://api.twitch.tv/helix/eventsub/subscriptions")
                {
                    Content = new StringContent(body, Encoding.UTF8, "application/json")
                };
                request.Headers.TryAddWithoutValidation("Client-Id", TwitchConstants.ClientId);
                request.Headers.TryAddWithoutValidation("Authorization", $"Bearer {token}");

                using var response = await Http.SendAsync(request, ct).ConfigureAwait(false);
                if (response.IsSuccessStatusCode)
                {
                    _subscribed = true;
                    Log($"Subscribed to Twitch {label} successfully.");
                    return true;
                }

                if (response.StatusCode == HttpStatusCode.Unauthorized && attempt == 0 && !_refreshFailed && TokenRefreshRequested is not null)
                {
                    string? fresh = null;
                    try { fresh = await TokenRefreshRequested(token).ConfigureAwait(false); } catch { }
                    _refreshFailed = string.IsNullOrWhiteSpace(fresh);
                    if (!string.IsNullOrWhiteSpace(fresh))
                    {
                        _accessToken = fresh;
                        continue;
                    }
                }

                var error = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
                Log($"Failed to subscribe to {label}: {response.StatusCode} - {error}");
                return false;
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            Log($"Error subscribing to {label}: {ex.Message}");
            return false;
        }
    }

    private void Log(string message)
    {
        LogMessage?.Invoke(message);
    }

    public async ValueTask DisposeAsync()
    {
        lock (_lock)
        {
            if (_disposed) return;
            _disposed = true;
            DisconnectInternal();
        }

        if (_listenTask is not null)
        {
            try
            {
                await _listenTask.ConfigureAwait(false);
            }
            catch { }
        }
    }
}
