using System.Globalization;
using System.Net;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text.Json;
using StreamerHub.Core.Rpc;

namespace StreamerHub.Core.TikTok;

/// <summary>
/// Reads a TikTok LIVE chat by @username, the way the TikTok website does, as an anonymous viewer.
///
/// There is no official API for reading LIVE chat. This follows the method of the open-source
/// TikTok-Live-Connector: the room id comes from TikTok's public web endpoint, Euler Stream's free signing
/// service returns a signed connection (TikTok requires a signature the browser computes in obfuscated
/// code), and the chat then arrives over TikTok's own WebSocket in protobuf. It is read-only, needs no
/// TikTok login, and can break whenever TikTok changes its site.
///
/// The loop: check whether the account is live (every 30 s while offline), connect when it is, heartbeat
/// every 10 s, treat 35 s of silence as a dead socket, and retry failures with a growing wait (5 s to 2 min).
/// </summary>
public sealed class TikTokLiveClient : IAsyncDisposable
{
    public const string UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    private const string SignBase = "https://api.eulerstream.com";
    private static readonly TimeSpan OfflinePoll = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan HeartbeatEvery = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan SilenceLimit = TimeSpan.FromSeconds(35);

    private readonly HttpClient _http;
    private readonly string _clientName;
    private readonly object _lock = new();
    private CancellationTokenSource? _cts;
    private Task? _runTask;
    private TikTokStatus _status = new();
    private readonly HashSet<string> _seenIds = new(StringComparer.Ordinal);
    private readonly Queue<string> _seenOrder = new();

    public TikTokLiveClient(HttpClient? http = null, string? clientVersion = null)
    {
        _http = http ?? new HttpClient(new HttpClientHandler { AutomaticDecompression = DecompressionMethods.All, UseCookies = false })
        {
            Timeout = TimeSpan.FromSeconds(20),
        };
        _clientName = "streamer-hub/" + (clientVersion ?? "0");
    }

    public event Action<TikTokLiveEvent>? EventReceived;
    public event Action<TikTokStatus>? StatusChanged;
    public event Action<string>? LogMessage;

    public TikTokStatus Status
    {
        get { lock (_lock) return _status; }
    }

    /// <summary>Starts watching @username (any running watch is stopped first).</summary>
    public void Start(string username)
    {
        var clean = NormalizeUsername(username);
        Stop();
        if (clean.Length == 0) return;
        lock (_lock)
        {
            _cts = new CancellationTokenSource();
            var ct = _cts.Token;
            SetStatus(new TikTokStatus { State = TikTokConnectionState.Checking, Username = clean });
            _runTask = Task.Run(() => RunAsync(clean, ct));
        }
    }

    public void Stop()
    {
        CancellationTokenSource? cts;
        lock (_lock)
        {
            cts = _cts;
            _cts = null;
            _runTask = null;
        }
        if (cts is null) return;
        try { cts.Cancel(); } catch { }
        cts.Dispose();
        SetStatus(new TikTokStatus { State = TikTokConnectionState.Idle });
    }

    /// <summary>Accepts "name", "@name" or a tiktok.com profile / live link.</summary>
    public static string NormalizeUsername(string? input)
    {
        var value = (input ?? string.Empty).Trim();
        var at = value.IndexOf('@');
        if (value.Contains("tiktok.com", StringComparison.OrdinalIgnoreCase) && at >= 0) value = value[(at + 1)..];
        value = value.TrimStart('@');
        var cut = value.IndexOfAny(new[] { '/', '?', '#', ' ' });
        if (cut >= 0) value = value[..cut];
        // TikTok usernames: letters, digits, underscore and dot, up to 24 characters
        var chars = value.Where(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '.').ToArray();
        var clean = new string(chars).ToLowerInvariant();
        return clean.Length > 24 ? clean[..24] : clean;
    }

    private async Task RunAsync(string username, CancellationToken ct)
    {
        var backoff = TimeSpan.FromSeconds(5);
        while (!ct.IsCancellationRequested)
        {
            TimeSpan wait;
            try
            {
                var room = await FetchRoomAsync(username, ct).ConfigureAwait(false);
                if (!room.IsLive)
                {
                    SetStatus(new TikTokStatus { State = TikTokConnectionState.Offline, Username = username, RoomId = room.RoomId });
                    wait = OfflinePoll;
                }
                else
                {
                    SetStatus(new TikTokStatus { State = TikTokConnectionState.Connecting, Username = username, RoomId = room.RoomId });
                    var wasLive = await ListenAsync(username, room.RoomId, ct).ConfigureAwait(false);
                    if (wasLive) backoff = TimeSpan.FromSeconds(5);
                    // Straight back to the live check: it decides whether the stream really ended
                    wait = TimeSpan.FromSeconds(2);
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return;
            }
            catch (TikTokConnectException ex)
            {
                Log($"TikTok LIVE @{username}: {ex.Message}");
                SetStatus(new TikTokStatus { State = TikTokConnectionState.Error, Username = username, Error = ex.Code, Detail = ex.Message });
                wait = ex.Code switch
                {
                    "user-not-found" => TimeSpan.FromMinutes(2),
                    "rate-limited" => TimeSpan.FromSeconds(Math.Max(60, backoff.TotalSeconds)),
                    _ => backoff,
                };
                backoff = TimeSpan.FromSeconds(Math.Min(backoff.TotalSeconds * 2, 120));
            }
            catch (Exception ex)
            {
                Log($"TikTok LIVE @{username}: {ex.Message}");
                SetStatus(new TikTokStatus { State = TikTokConnectionState.Error, Username = username, Error = "network", Detail = ex.Message });
                wait = backoff;
                backoff = TimeSpan.FromSeconds(Math.Min(backoff.TotalSeconds * 2, 120));
            }

            try { await Task.Delay(wait, ct).ConfigureAwait(false); }
            catch (OperationCanceledException) { return; }
        }
    }

    public sealed record RoomInfo(string RoomId, bool IsLive);

    private async Task<RoomInfo> FetchRoomAsync(string username, CancellationToken ct)
    {
        var url = "https://www.tiktok.com/api-live/user/room/?aid=1988&app_name=tiktok_web&device_platform=web_pc"
            + "&app_language=en&browser_language=en-US&sourceType=54&uniqueId=" + Uri.EscapeDataString(username);
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.TryAddWithoutValidation("User-Agent", UserAgent);
        request.Headers.TryAddWithoutValidation("Referer", "https://www.tiktok.com/");
        request.Headers.TryAddWithoutValidation("Accept", "application/json");
        using var response = await _http.SendAsync(request, ct).ConfigureAwait(false);
        var body = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
        {
            throw new TikTokConnectException("network", $"TikTok answered {(int)response.StatusCode} when looking up the account");
        }
        return ParseRoomInfo(body);
    }

    /// <summary>Reads TikTok's api-live/user/room answer. Status 2 = live, 4 = offline.</summary>
    public static RoomInfo ParseRoomInfo(string json)
    {
        JsonDocument doc;
        try { doc = JsonDocument.Parse(json); }
        catch (JsonException) { throw new TikTokConnectException("network", "TikTok sent an unreadable answer (it may be blocking this network)"); }
        using (doc)
        {
            var root = doc.RootElement;
            var code = root.TryGetProperty("statusCode", out var sc) && sc.TryGetInt64(out var scv) ? scv : 0;
            if (code == 19881007) throw new TikTokConnectException("user-not-found", "no TikTok account with this @username");
            if (code != 0)
            {
                var msg = root.TryGetProperty("message", out var m) ? m.GetString() : null;
                throw new TikTokConnectException("network", $"TikTok error {code} {msg}".Trim());
            }
            if (!root.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Object)
                throw new TikTokConnectException("network", "TikTok's answer had no account data");
            var roomId = data.TryGetProperty("user", out var user) && user.TryGetProperty("roomId", out var rid) ? rid.GetString() ?? string.Empty : string.Empty;
            var status = 0;
            if (data.TryGetProperty("liveRoom", out var live) && live.TryGetProperty("status", out var ls) && ls.TryGetInt32(out var lsv)) status = lsv;
            else if (user.ValueKind == JsonValueKind.Object && user.TryGetProperty("status", out var us) && us.TryGetInt32(out var usv)) status = usv;
            return new RoomInfo(roomId, status == 2 && roomId.Length > 0 && roomId != "0");
        }
    }

    private sealed record SignedConnection(TikTokWebcast.FetchResult Initial, string Cookie, string RoomId);

    private async Task<SignedConnection> SignAsync(string roomId, CancellationToken ct)
    {
        var url = $"{SignBase}/webcast/rooms/{Uri.EscapeDataString(roomId)}/connect?client={Uri.EscapeDataString(_clientName)}"
            + $"&user_agent={Uri.EscapeDataString(UserAgent)}&client_enter=true&platform=web";
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.TryAddWithoutValidation("Accept", "application/protobuf,application/json");
        request.Headers.TryAddWithoutValidation("User-Agent", _clientName + " windows");
        HttpResponseMessage response;
        try
        {
            response = await _http.SendAsync(request, ct).ConfigureAwait(false);
        }
        catch (HttpRequestException ex)
        {
            throw new TikTokConnectException("sign-failed", "could not reach the signing service (Euler Stream): " + ex.Message);
        }
        using (response)
        {
            var bytes = await response.Content.ReadAsByteArrayAsync(ct).ConfigureAwait(false);
            if ((int)response.StatusCode == 429) throw new TikTokConnectException("rate-limited", "the free signing service is busy (too many connections), waiting before trying again");
            if ((int)response.StatusCode == 402) throw new TikTokConnectException("sign-failed", "the signing service now asks for a paid plan");
            if (!response.IsSuccessStatusCode) throw new TikTokConnectException("sign-failed", $"the signing service answered {(int)response.StatusCode}");
            var cookieHeader = response.Headers.TryGetValues("x-set-tt-cookie", out var c) ? string.Join("; ", c) : string.Empty;
            if (cookieHeader.Length == 0) throw new TikTokConnectException("sign-failed", "the signing service returned no session");
            var signedRoom = response.Headers.TryGetValues("x-room-id", out var r) ? r.FirstOrDefault() ?? roomId : roomId;
            var initial = TikTokWebcast.ReadFetchResult(bytes);
            if (string.IsNullOrEmpty(initial.Cursor) || string.IsNullOrEmpty(initial.PushServer))
                throw new TikTokConnectException("sign-failed", "the signing service returned an incomplete connection");
            return new SignedConnection(initial, cookieHeader, string.IsNullOrWhiteSpace(signedRoom) ? roomId : signedRoom);
        }
    }

    /// <summary>The cookie pairs out of a Set-Cookie style header (attributes such as Path or Expires dropped).</summary>
    public static IReadOnlyList<KeyValuePair<string, string>> ParseCookiePairs(string header)
    {
        var attributes = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "path", "domain", "expires", "max-age", "secure", "httponly", "samesite", "priority", "partitioned" };
        var pairs = new List<KeyValuePair<string, string>>();
        foreach (var part in header.Split(new[] { ';', ',' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var eq = part.IndexOf('=');
            if (eq <= 0) continue;
            var name = part[..eq].Trim();
            if (attributes.Contains(name)) continue;
            // An "expires" date contains a comma, which leaves pieces like "18-Dec-2027 10:00:00 GMT": skip those
            if (name.Contains(' ')) continue;
            pairs.Add(new KeyValuePair<string, string>(name, part[(eq + 1)..].Trim()));
        }
        return pairs;
    }

    public static Uri BuildSocketUri(TikTokWebcast.FetchResult initial, string roomId)
    {
        var tz = TimeZoneInfo.Local.HasIanaId ? TimeZoneInfo.Local.Id : (TimeZoneInfo.TryConvertWindowsIdToIanaId(TimeZoneInfo.Local.Id, out var iana) ? iana : "Etc/UTC");
        var query = new List<KeyValuePair<string, string>>
        {
            new("version_code", "180800"), new("aid", "1988"), new("app_language", "en"), new("app_name", "tiktok_web"),
            new("browser_platform", "Win32"), new("browser_language", "en-US"), new("browser_name", "Mozilla"),
            new("browser_version", UserAgent["Mozilla/".Length..]), new("browser_online", "true"), new("cookie_enabled", "true"),
            new("tz_name", tz), new("device_platform", "web"), new("identity", "audience"), new("live_id", "12"),
            new("webcast_language", "en"), new("ws_direct", "0"), new("sup_ws_ds_opt", "1"), new("update_version_code", "2.0.0"),
            new("did_rule", "3"), new("screen_height", "1080"), new("screen_width", "1920"), new("heartbeat_duration", "0"),
            new("resp_content_type", "protobuf"), new("history_comment_count", "6"), new("client_enter", "1"),
            new("last_rtt", (100 + Random.Shared.Next(0, 100)).ToString(CultureInfo.InvariantCulture)),
            new("compress", "gzip"), new("room_id", roomId), new("internal_ext", initial.InternalExt), new("cursor", initial.Cursor),
        };
        foreach (var (key, value) in initial.RouteParams)
        {
            if (string.IsNullOrEmpty(value)) continue;
            query.RemoveAll(p => p.Key == key);
            query.Add(new(key, value));
        }
        var qs = string.Join("&", query.Select(p => Uri.EscapeDataString(p.Key) + "=" + Uri.EscapeDataString(p.Value)));
        var baseUrl = initial.PushServer.Contains('?') ? initial.PushServer + "&" : initial.PushServer + "?";
        return new Uri(baseUrl + qs + "&version_code=270000");
    }

    /// <returns>True when the socket reached the live state (chat was flowing) before it ended.</returns>
    private async Task<bool> ListenAsync(string username, string roomId, CancellationToken ct)
    {
        var signed = await SignAsync(roomId, ct).ConfigureAwait(false);
        roomId = signed.RoomId;
        // The batch that comes with the signature is recent history; only a "stream ended" in it matters
        foreach (var raw in signed.Initial.Messages)
        {
            if (raw.Method == "WebcastControlMessage" && TikTokWebcast.Decode(raw)?.Kind == TikTokEventKind.StreamEnded)
            {
                SetStatus(new TikTokStatus { State = TikTokConnectionState.Offline, Username = username, RoomId = roomId });
                return false;
            }
            if (raw.Method == "WebcastChatMessage") Remember(TikTokWebcast.Decode(raw)?.MessageId);
        }

        var uri = BuildSocketUri(signed.Initial, roomId);
        using var ws = new ClientWebSocket();
        ws.Options.SetRequestHeader("User-Agent", UserAgent);
        ws.Options.SetRequestHeader("Origin", "https://www.tiktok.com");
        ws.Options.Cookies = new CookieContainer();
        foreach (var (name, value) in ParseCookiePairs(signed.Cookie))
        {
            try { ws.Options.Cookies.Add(new Cookie(name, value, "/", uri.Host)); } catch (CookieException) { }
        }
        ws.Options.KeepAliveInterval = TimeSpan.Zero;

        using (var connectTimeout = CancellationTokenSource.CreateLinkedTokenSource(ct))
        {
            connectTimeout.CancelAfter(TimeSpan.FromSeconds(15));
            try
            {
                await ws.ConnectAsync(uri, connectTimeout.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                throw new TikTokConnectException("network", "TikTok's chat server did not answer");
            }
            catch (WebSocketException ex)
            {
                throw new TikTokConnectException("network", "TikTok refused the chat connection: " + ex.Message);
            }
        }

        var sendGate = new SemaphoreSlim(1, 1);
        async Task SendAsync(byte[] frame)
        {
            await sendGate.WaitAsync(ct).ConfigureAwait(false);
            try { await ws.SendAsync(frame, WebSocketMessageType.Binary, true, ct).ConfigureAwait(false); }
            finally { sendGate.Release(); }
        }

        var enterId = RandomNumberGenerator.GetInt32(1, int.MaxValue) * 4294967296L + RandomNumberGenerator.GetInt32(0, int.MaxValue);
        await SendAsync(TikTokWebcast.BuildEnterRoomFrame(roomId, enterId)).ConfigureAwait(false);
        Log($"TikTok LIVE @{username}: connected to room {roomId}.");
        SetStatus(new TikTokStatus { State = TikTokConnectionState.Live, Username = username, RoomId = roomId, Since = DateTimeOffset.UtcNow.ToString("o") });

        using var loopCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        var heartbeat = Task.Run(async () =>
        {
            long seq = 1;
            while (!loopCts.IsCancellationRequested)
            {
                await Task.Delay(HeartbeatEvery, loopCts.Token).ConfigureAwait(false);
                await SendAsync(TikTokWebcast.BuildHeartbeatFrame(roomId, seq++)).ConfigureAwait(false);
            }
        }, loopCts.Token);

        var buffer = new byte[64 * 1024];
        using var frame = new MemoryStream();
        var ended = false;
        try
        {
            while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested && !ended)
            {
                frame.SetLength(0);
                WebSocketReceiveResult result;
                do
                {
                    using var silence = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    silence.CancelAfter(SilenceLimit);
                    try
                    {
                        result = await ws.ReceiveAsync(buffer, silence.Token).ConfigureAwait(false);
                    }
                    catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                    {
                        throw new TikTokConnectException("network", $"no data from TikTok for {(int)SilenceLimit.TotalSeconds}s, reconnecting");
                    }
                    if (result.MessageType == WebSocketMessageType.Close) break;
                    frame.Write(buffer, 0, result.Count);
                } while (!result.EndOfMessage);

                if (result.MessageType == WebSocketMessageType.Close)
                {
                    Log($"TikTok LIVE @{username}: chat connection closed ({ws.CloseStatus} {ws.CloseStatusDescription}).");
                    break;
                }

                ended = await HandleFrameAsync(frame.ToArray(), SendAsync).ConfigureAwait(false);
            }
        }
        catch (WebSocketException ex)
        {
            Log($"TikTok LIVE @{username}: chat connection lost ({ex.Message}).");
        }
        finally
        {
            loopCts.Cancel();
            try { await heartbeat.ConfigureAwait(false); } catch { }
            if (ws.State == WebSocketState.Open)
            {
                try { await ws.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, "bye", CancellationToken.None).ConfigureAwait(false); } catch { }
            }
        }

        if (ended)
        {
            Log($"TikTok LIVE @{username}: the LIVE ended.");
            SetStatus(new TikTokStatus { State = TikTokConnectionState.Offline, Username = username, RoomId = roomId });
        }
        return true;
    }

    /// <returns>True when TikTok said the stream ended.</returns>
    private async Task<bool> HandleFrameAsync(byte[] data, Func<byte[], Task> send)
    {
        TikTokWebcast.PushFrame push;
        try { push = TikTokWebcast.ReadPushFrame(data); }
        catch (FormatException) { return false; }
        if (push.PayloadType != "msg" || push.PayloadEncoding != "pb" || push.Payload.Length == 0) return false;

        TikTokWebcast.FetchResult batch;
        try { batch = TikTokWebcast.ReadFetchResult(TikTokWebcast.Gunzip(push.Payload)); }
        catch (Exception ex) when (ex is FormatException or InvalidDataException) { return false; }

        if (batch.NeedAck && push.LogId != 0 && batch.InternalExt.Length > 0)
        {
            try { await send(TikTokWebcast.BuildAckFrame(push.LogId, batch.InternalExt)).ConfigureAwait(false); } catch { }
        }

        var ended = false;
        foreach (var raw in batch.Messages)
        {
            var ev = TikTokWebcast.Decode(raw);
            if (ev is null) continue;
            if (ev.Kind == TikTokEventKind.StreamEnded) { ended = true; continue; }
            if (!Remember(ev.MessageId)) continue;
            try { EventReceived?.Invoke(ev); } catch (Exception ex) { Log("TikTok event handler failed: " + ex.Message); }
        }
        return ended;
    }

    /// <summary>False when this message id was already seen (a reconnect can replay the last few).</summary>
    private bool Remember(string? id)
    {
        if (string.IsNullOrEmpty(id) || id == "0") return true;
        lock (_seenIds)
        {
            if (!_seenIds.Add(id)) return false;
            _seenOrder.Enqueue(id);
            while (_seenOrder.Count > 2000) _seenIds.Remove(_seenOrder.Dequeue());
            return true;
        }
    }

    private void SetStatus(TikTokStatus status)
    {
        lock (_lock) _status = status;
        try { StatusChanged?.Invoke(status); } catch { }
    }

    private void Log(string message)
    {
        try { LogMessage?.Invoke(message); } catch { }
    }

    public ValueTask DisposeAsync()
    {
        Stop();
        return ValueTask.CompletedTask;
    }
}

public sealed class TikTokConnectException : Exception
{
    public TikTokConnectException(string code, string message) : base(message) => Code = code;

    /// <summary>user-not-found, rate-limited, sign-failed or network: the UI shows a translated line for each.</summary>
    public string Code { get; }
}
