using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using StreamerHub.Core.Audio;

namespace StreamerHub.Core.Obs;

public sealed record ObsAudioSourceInfo(string Name, string Kind, bool Muted);
/// <summary>ServerEnabled is false when OBS has its WebSocket server switched off, so nothing can connect to it.</summary>
public sealed record ObsAutoDetectResult(bool Found, string Host, int Port, string Password, bool AuthRequired, string? ConfigPath, bool ServerEnabled = true);

/// <summary>
/// Whether OBS is streaming. Live is null while OBS is not connected. Fresh is true when the start was seen happening
/// (StartedAt is that moment) and false when OBS was already streaming on connect (StartedAt comes from its duration).
/// </summary>
public sealed record ObsStreamState(bool? Live, DateTimeOffset? StartedAt = null, bool Fresh = false);

public enum ObsConnectFailure { None, Unreachable, WrongPassword, ServerDisabled }

public sealed class ObsWebSocketClient : IAsyncDisposable
{
    /// <summary>One socket and its own state, so a closing connection never touches the one that replaced it.</summary>
    private sealed class Connection
    {
        public readonly ClientWebSocket Ws = new();
        public readonly CancellationTokenSource Cts = new();
        public readonly SemaphoreSlim SendGate = new(1, 1);
        /// <summary>True once OBS accepted us, false when the socket closed first.</summary>
        public readonly TaskCompletionSource<bool> Identified = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public string Password = string.Empty;
        public volatile bool Ready;
    }

    // obs-websocket's EventSubscription bits: General 1 << 0, Inputs 1 << 3, Outputs 1 << 6
    private const int GeneralEvents = 1, InputEvents = 8, OutputEvents = 64;
    private const int CloseAuthFailed = 4009;

    private Connection? _conn;
    private readonly object _lock = new();
    /// <summary>One connection attempt at a time: the retry loop, the Connect button and a mute step can ask together.</summary>
    private readonly SemaphoreSlim _connectGate = new(1, 1);
    private readonly SemaphoreSlim _retryNow = new(0, 1);
    private readonly Dictionary<string, TaskCompletionSource<JsonElement>> _pendingRequests = new(StringComparer.Ordinal);

    private string _host = "127.0.0.1";
    private int _port = 4455;
    private string _password = string.Empty;
    private volatile bool _disposed;
    private CancellationTokenSource? _autoCts;
    private readonly TimedMutes _mutes;

    public ObsWebSocketClient()
    {
        _mutes = new TimedMutes(name => GetInputMuteAsync(name), (name, muted) => SetInputMuteAsync(name, muted), log: msg => LogMessage?.Invoke("[OBS] " + msg));
    }

    public bool IsConnected => _conn is { Ready: true } c && c.Ws.State == WebSocketState.Open;
    public string Host => _host;
    public int Port => _port;
    public string Password => _password;
    public bool HasPassword => !string.IsNullOrEmpty(_password);
    public string? LastError { get; private set; }
    public ObsConnectFailure LastFailure { get; private set; }
    public ObsStreamState Stream { get; private set; } = new(null);
    public bool AutoConnect => _autoCts is not null;

    /// <summary>Wait between automatic attempts.</summary>
    public TimeSpan RetryDelay { get; init; } = TimeSpan.FromSeconds(4);
    public Func<ObsAutoDetectResult> ReadLocalConfig { get; init; } = TryAutoDetectLocalConfig;

    public static ObsAutoDetectResult TryAutoDetectLocalConfig()
    {
        try
        {
            var appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            var configPath = Path.Combine(appData, "obs-studio", "plugin_config", "obs-websocket", "config.json");
            if (File.Exists(configPath))
            {
                var text = File.ReadAllText(configPath);
                using var doc = JsonDocument.Parse(text);
                var root = doc.RootElement;
                var port = root.TryGetProperty("server_port", out var p) ? p.GetInt32() : 4455;
                var password = root.TryGetProperty("server_password", out var pw) ? pw.GetString() ?? string.Empty : string.Empty;
                var authRequired = root.TryGetProperty("auth_required", out var ar) && ar.GetBoolean();
                var enabled = !root.TryGetProperty("server_enabled", out var se) || se.ValueKind != JsonValueKind.False;
                return new ObsAutoDetectResult(true, "127.0.0.1", port, password, authRequired, configPath, enabled);
            }
        }
        catch
        {
        }
        return new ObsAutoDetectResult(false, "127.0.0.1", 4455, string.Empty, false, null);
    }

    public event Action<bool>? ConnectionChanged;
    public event Action<ObsStreamState>? StreamChanged;
    /// <summary>The retry loop connected with the port and password OBS has now instead of the saved ones.</summary>
    public event Action<ObsAutoDetectResult>? LocalConfigAdopted;
    public event Action<string>? LogMessage;

    public void Configure(string host, int port, string password)
    {
        lock (_lock)
        {
            _host = string.IsNullOrWhiteSpace(host) ? "127.0.0.1" : host.Trim();
            _port = port > 0 ? port : 4455;
            _password = password ?? string.Empty;
        }
    }

    /// <summary>
    /// Keeps OBS connected while on: tries now and every few seconds until OBS answers, and again whenever it closes.
    /// So it does not matter whether the app or OBS is opened first.
    /// </summary>
    public void SetAutoConnect(bool on)
    {
        CancellationTokenSource? start = null;
        lock (_lock)
        {
            if (_disposed || on == (_autoCts is not null)) return;
            if (on)
            {
                start = _autoCts = new CancellationTokenSource();
            }
            else
            {
                _autoCts!.Cancel();
                _autoCts = null;
            }
        }
        if (start is not null) _ = Task.Run(() => AutoConnectLoopAsync(start.Token));
    }

    private async Task AutoConnectLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                if (!IsConnected && !await ConnectAsync(ct).ConfigureAwait(false) && !ct.IsCancellationRequested)
                {
                    await TryLocalConfigAsync(ct).ConfigureAwait(false);
                }
                // Woken early when the connection drops; the pause then lets OBS finish closing
                // A refused password will not fix itself in a few seconds, so that is asked less often
                var pause = !IsConnected && LastFailure == ObsConnectFailure.WrongPassword ? RetryDelay * 5 : RetryDelay;
                await _retryNow.WaitAsync(pause, ct).ConfigureAwait(false);
                if (!IsConnected) await Task.Delay(RetryDelay / 4, ct).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                LastError = ex.Message;
                try { await Task.Delay(RetryDelay, ct).ConfigureAwait(false); } catch { return; }
            }
        }
    }

    /// <summary>The saved port or password failed: if OBS on this PC has different ones now, use those.</summary>
    private async Task TryLocalConfigAsync(CancellationToken ct)
    {
        var savedFailure = LastFailure;
        string host; int port; string password;
        lock (_lock) { host = _host; port = _port; password = _password; }
        if (host is not ("127.0.0.1" or "localhost" or "::1")) return;
        var local = ReadLocalConfig();
        if (!local.Found) return;
        if (!local.ServerEnabled && savedFailure == ObsConnectFailure.Unreachable)
        {
            LastFailure = ObsConnectFailure.ServerDisabled;
            return;
        }
        if (local.Port == port && (local.Password == password || !local.AuthRequired)) return;

        Configure(local.Host, local.Port, local.Password);
        if (await ConnectAsync(ct).ConfigureAwait(false))
        {
            LocalConfigAdopted?.Invoke(local);
            return;
        }
        // Did not help: keep what the user saved, unless they changed it meanwhile
        lock (_lock)
        {
            if (_host == local.Host && _port == local.Port && _password == local.Password)
            {
                _host = host; _port = port; _password = password;
            }
        }
        if (savedFailure == ObsConnectFailure.WrongPassword) LastFailure = savedFailure;
    }

    public async Task<bool> ConnectAsync(CancellationToken cancellationToken = default)
    {
        await _connectGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            string host, password; int port;
            lock (_lock) { host = _host; port = _port; password = _password; }
            var uri = new Uri($"ws://{host}:{port}");

            // Someone else connected while this call waited its turn
            if (IsConnected && _connectedTo == uri && _conn?.Password == password) return true;
            Drop();
            if (_disposed) return false;

            var conn = new Connection { Password = password };
            conn.Ws.Options.KeepAliveInterval = TimeSpan.FromSeconds(5);
            try
            {
                using var timeoutCts = new CancellationTokenSource(TimeSpan.FromSeconds(4));
                using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, timeoutCts.Token);
                await conn.Ws.ConnectAsync(uri, linkedCts.Token).ConfigureAwait(false);

                lock (_lock) { _conn = conn; _connectedTo = uri; }
                _ = Task.Run(() => ReadLoopAsync(conn));

                var ok = await conn.Identified.Task.WaitAsync(TimeSpan.FromSeconds(3), cancellationToken).ConfigureAwait(false);
                if (!ok)
                {
                    var refused = (int?)conn.Ws.CloseStatus == CloseAuthFailed;
                    LastFailure = refused ? ObsConnectFailure.WrongPassword : ObsConnectFailure.Unreachable;
                    LastError = refused ? "OBS refused the password" : "OBS closed the connection";
                    Drop();
                    return false;
                }
            }
            catch (Exception ex)
            {
                if (!cancellationToken.IsCancellationRequested)
                {
                    LastFailure = ObsConnectFailure.Unreachable;
                    LastError = ex is TimeoutException ? "Identification timeout" : ex.Message;
                }
                Drop();
                try { conn.Ws.Dispose(); } catch { }
                return false;
            }

            LastError = null;
            LastFailure = ObsConnectFailure.None;
            LogMessage?.Invoke($"[OBS] Connected & Identified on ws://{host}:{port}");
            ConnectionChanged?.Invoke(true);
            _ = Task.Run(() => ReadStreamStatusAsync(conn));
            return true;
        }
        finally
        {
            _connectGate.Release();
        }
    }

    private Uri? _connectedTo;

    /// <summary>Disconnects and stays disconnected (automatic connecting is switched off too).</summary>
    public void Disconnect()
    {
        SetAutoConnect(false);
        Drop();
        ConnectionChanged?.Invoke(false);
    }

    private void Drop()
    {
        lock (_lock)
        {
            var conn = _conn;
            _conn = null;
            if (conn is not null)
            {
                conn.Ready = false;
                try { conn.Cts.Cancel(); } catch { }
                try { conn.Ws.Abort(); } catch { }
                try { conn.Ws.Dispose(); } catch { }
            }
            foreach (var kvp in _pendingRequests) kvp.Value.TrySetCanceled();
            _pendingRequests.Clear();
        }
        SetStream(new ObsStreamState(null));
    }

    private void SetStream(ObsStreamState next)
    {
        lock (_lock)
        {
            if (Stream == next) return;
            Stream = next;
        }
        StreamChanged?.Invoke(next);
    }

    /// <summary>Is OBS already streaming, and since when? Asked once on connect; after that OBS sends events.</summary>
    private async Task ReadStreamStatusAsync(Connection conn)
    {
        for (var attempt = 0; attempt < 3 && ReferenceEquals(_conn, conn) && conn.Ready; attempt++)
        {
            var res = await SendRequestAsync("GetStreamStatus").ConfigureAwait(false);
            if (res is { } r && r.TryGetProperty("responseData", out var data) && data.ValueKind == JsonValueKind.Object &&
                data.TryGetProperty("outputActive", out var active))
            {
                // An event that arrived meanwhile is newer than this answer
                if (!ReferenceEquals(_conn, conn) || Stream.Live is not null) return;
                var ms = data.TryGetProperty("outputDuration", out var d) && d.TryGetDouble(out var dur) ? dur : 0;
                SetStream(active.ValueKind == JsonValueKind.True
                    ? new ObsStreamState(true, DateTimeOffset.UtcNow - TimeSpan.FromMilliseconds(ms))
                    : new ObsStreamState(false));
                return;
            }
            await Task.Delay(1000).ConfigureAwait(false);
        }
    }

    private async Task ReadLoopAsync(Connection conn)
    {
        var buffer = new byte[65536];
        var ms = new MemoryStream();
        var ct = conn.Cts.Token;

        try
        {
            while (!ct.IsCancellationRequested && conn.Ws.State == WebSocketState.Open)
            {
                ms.SetLength(0);
                WebSocketReceiveResult result;
                do
                {
                    result = await conn.Ws.ReceiveAsync(buffer, ct).ConfigureAwait(false);
                    if (result.MessageType == WebSocketMessageType.Close) return;
                    ms.Write(buffer, 0, result.Count);
                }
                while (!result.EndOfMessage);

                ms.Position = 0;
                using var doc = JsonDocument.Parse(ms);
                ProcessMessage(conn, doc.RootElement);
            }
        }
        catch (OperationCanceledException) { }
        catch (Exception ex)
        {
            if (ReferenceEquals(_conn, conn)) LastError = ex.Message;
        }
        finally
        {
            var wasReady = conn.Ready;
            conn.Ready = false;
            conn.Identified.TrySetResult(false);
            // Only the connection in use reports a drop; a replaced one ends quietly
            if (wasReady && ReferenceEquals(_conn, conn))
            {
                Drop();
                ConnectionChanged?.Invoke(false);
                try { _retryNow.Release(); } catch (SemaphoreFullException) { }
            }
        }
    }

    private void ProcessMessage(Connection conn, JsonElement root)
    {
        if (!root.TryGetProperty("op", out var opElem)) return;
        var op = opElem.GetInt32();

        switch (op)
        {
            case 0: // Hello
                HandleHello(conn, root.GetProperty("d"));
                break;

            case 2: // Identified
                conn.Ready = true;
                conn.Identified.TrySetResult(true);
                break;

            case 5: // Event
                HandleEvent(root.GetProperty("d"));
                break;

            case 7: // RequestResponse
                HandleRequestResponse(root.GetProperty("d"));
                break;
        }
    }

    private void HandleEvent(JsonElement d)
    {
        if (!d.TryGetProperty("eventType", out var type) || !d.TryGetProperty("eventData", out var data)) return;
        if (type.GetString() == "InputMuteStateChanged")
        {
            // Not awaited: checking asks OBS, and the answer arrives on this same loop
            if (data.TryGetProperty("inputName", out var input) && input.GetString() is { } name) _ = Task.Run(() => _mutes.CheckAsync(name));
            return;
        }
        if (type.GetString() != "StreamStateChanged" || !data.TryGetProperty("outputState", out var state)) return;
        switch (state.GetString())
        {
            case "OBS_WEBSOCKET_OUTPUT_STARTED":
                if (Stream.Live != true) SetStream(new ObsStreamState(true, DateTimeOffset.UtcNow, Fresh: true));
                break;
            case "OBS_WEBSOCKET_OUTPUT_STOPPED":
                SetStream(new ObsStreamState(false));
                break;
            // STARTING may still fail, and RECONNECTING / RECONNECTED are the same stream
        }
    }

    private void HandleHello(Connection conn, JsonElement d)
    {
        string? authString = null;

        if (d.TryGetProperty("authentication", out var authElem) &&
            authElem.TryGetProperty("challenge", out var chalElem) &&
            authElem.TryGetProperty("salt", out var saltElem))
        {
            var challenge = chalElem.GetString() ?? string.Empty;
            var salt = saltElem.GetString() ?? string.Empty;

            using var sha = SHA256.Create();
            var secretBytes = Encoding.UTF8.GetBytes(conn.Password + salt);
            var secretHash = Convert.ToBase64String(sha.ComputeHash(secretBytes));
            var authBytes = Encoding.UTF8.GetBytes(secretHash + challenge);
            authString = Convert.ToBase64String(sha.ComputeHash(authBytes));
        }

        var identifyData = new JsonObject
        {
            ["rpcVersion"] = 1,
            ["eventSubscriptions"] = GeneralEvents | InputEvents | OutputEvents
        };

        if (authString != null)
        {
            identifyData["authentication"] = authString;
        }

        var payload = new JsonObject
        {
            ["op"] = 1,
            ["d"] = identifyData
        };

        _ = SendJsonAsync(conn, payload);
    }

    private void HandleRequestResponse(JsonElement d)
    {
        if (!d.TryGetProperty("requestId", out var reqIdElem)) return;
        var reqId = reqIdElem.GetString();
        if (reqId == null) return;

        TaskCompletionSource<JsonElement>? tcs;
        lock (_lock)
        {
            _pendingRequests.Remove(reqId, out tcs);
        }

        if (tcs != null)
        {
            tcs.TrySetResult(d.Clone());
        }
    }

    private static async Task<bool> SendJsonAsync(Connection? conn, JsonObject json, CancellationToken ct = default)
    {
        if (conn is null || conn.Ws.State != WebSocketState.Open) return false;

        var bytes = Encoding.UTF8.GetBytes(json.ToJsonString());
        // A socket allows one send at a time
        await conn.SendGate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            await conn.Ws.SendAsync(bytes, WebSocketMessageType.Text, true, ct).ConfigureAwait(false);
            return true;
        }
        finally
        {
            conn.SendGate.Release();
        }
    }

    public async Task<JsonElement?> SendRequestAsync(string requestType, JsonObject? requestData = null, CancellationToken ct = default)
    {
        if (!IsConnected) return null;

        var reqId = Guid.NewGuid().ToString("N");
        var tcs = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);

        lock (_lock)
        {
            _pendingRequests[reqId] = tcs;
        }

        var req = new JsonObject
        {
            ["op"] = 6,
            ["d"] = new JsonObject
            {
                ["requestType"] = requestType,
                ["requestId"] = reqId,
                ["requestData"] = requestData ?? new JsonObject()
            }
        };

        using var timeoutCts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(ct, timeoutCts.Token);

        try
        {
            var sent = await SendJsonAsync(_conn, req, linkedCts.Token).ConfigureAwait(false);
            if (!sent)
            {
                lock (_lock) { _pendingRequests.Remove(reqId); }
                return null;
            }

            using (linkedCts.Token.Register(() => tcs.TrySetCanceled()))
            {
                var response = await tcs.Task.ConfigureAwait(false);
                return response;
            }
        }
        catch
        {
            lock (_lock) { _pendingRequests.Remove(reqId); }
            return null;
        }
    }

    public async Task<IReadOnlyList<ObsAudioSourceInfo>> GetAudioSourcesAsync(CancellationToken ct = default)
    {
        var result = new List<ObsAudioSourceInfo>();
        if (!IsConnected) return result;

        var seenNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        try
        {
            // 1. Query special/global audio inputs (Mic/Aux, Desktop Audio, etc.)
            var specialRes = await SendRequestAsync("GetSpecialInputs", null, ct).ConfigureAwait(false);
            if (specialRes != null && specialRes.Value.TryGetProperty("responseData", out var specData))
            {
                foreach (var prop in specData.EnumerateObject())
                {
                    var sourceName = prop.Value.ValueKind == JsonValueKind.String ? prop.Value.GetString() : null;
                    if (!string.IsNullOrWhiteSpace(sourceName) && seenNames.Add(sourceName))
                    {
                        var isMuted = await GetInputMuteAsync(sourceName, ct).ConfigureAwait(false) ?? false;
                        var kind = prop.Name.StartsWith("mic", StringComparison.OrdinalIgnoreCase) ? "wasapi_input_capture" : "wasapi_output_capture";
                        result.Add(new ObsAudioSourceInfo(sourceName, kind, isMuted));
                    }
                }
            }

            // 2. Query all scene inputs from GetInputList
            var res = await SendRequestAsync("GetInputList", null, ct).ConfigureAwait(false);
            if (res != null &&
                res.Value.TryGetProperty("responseData", out var respData) &&
                respData.TryGetProperty("inputs", out var inputsElem) &&
                inputsElem.ValueKind == JsonValueKind.Array)
            {
                foreach (var input in inputsElem.EnumerateArray())
                {
                    var name = input.TryGetProperty("inputName", out var n) ? n.GetString() : null;
                    var kind = input.TryGetProperty("inputKind", out var k) ? k.GetString() : null;
                    var caps = input.TryGetProperty("inputKindCaps", out var c) ? c.GetInt64() : 0;
                    if (string.IsNullOrWhiteSpace(name)) continue;

                    if (seenNames.Contains(name)) continue;

                    // Filter to audio sources:
                    // In OBS libobs: OBS_SOURCE_AUDIO = (1 << 1) = 2
                    var hasAudioCap = (caps & 2) != 0;
                    var isAudioKind = kind != null && (
                        kind.Contains("audio", StringComparison.OrdinalIgnoreCase) ||
                        kind.Contains("wasapi", StringComparison.OrdinalIgnoreCase) ||
                        kind.Contains("capture", StringComparison.OrdinalIgnoreCase) ||
                        kind.Contains("input", StringComparison.OrdinalIgnoreCase) ||
                        kind.Contains("output", StringComparison.OrdinalIgnoreCase) ||
                        kind.Contains("mic", StringComparison.OrdinalIgnoreCase)
                    );

                    if (!hasAudioCap && !isAudioKind) continue;

                    var isMuted = await GetInputMuteAsync(name, ct).ConfigureAwait(false) ?? false;
                    seenNames.Add(name);
                    result.Add(new ObsAudioSourceInfo(name, kind ?? "wasapi_input_capture", isMuted));
                }
            }
        }
        catch (Exception ex)
        {
            LogMessage?.Invoke($"[OBS] Failed to query audio sources: {ex.Message}");
        }

        return result;
    }

    /// <summary>Null when OBS did not answer or has no such source.</summary>
    private async Task<bool?> GetInputMuteAsync(string inputName, CancellationToken ct = default)
    {
        try
        {
            var res = await SendRequestAsync("GetInputMute", new JsonObject { ["inputName"] = inputName }, ct).ConfigureAwait(false);
            if (res is { } r && r.TryGetProperty("responseData", out var data) && data.ValueKind == JsonValueKind.Object &&
                data.TryGetProperty("inputMuted", out var muted))
            {
                return muted.GetBoolean();
            }
        }
        catch { }
        return null;
    }

    public async Task<bool> SetInputMuteAsync(string inputName, bool mute, CancellationToken ct = default)
    {
        if (!IsConnected || string.IsNullOrWhiteSpace(inputName)) return false;

        var reqData = new JsonObject
        {
            ["inputName"] = inputName,
            ["inputMuted"] = mute
        };

        var res = await SendRequestAsync("SetInputMute", reqData, ct).ConfigureAwait(false);
        if (res == null) return false;

        if (res.Value.TryGetProperty("requestStatus", out var status) &&
            status.TryGetProperty("result", out var r))
        {
            return r.GetBoolean();
        }

        return false;
    }

    /// <summary>
    /// Mutes a source for a while. A source the streamer already muted is left alone, and only mutes made here are undone.
    /// </summary>
    public async Task<MuteResult> MuteInputForDurationAsync(string inputName, int durationSeconds)
    {
        if (!IsConnected || string.IsNullOrWhiteSpace(inputName)) return MuteResult.Failed;
        var result = await _mutes.MuteAsync(inputName, durationSeconds).ConfigureAwait(false);
        LogMessage?.Invoke(result switch
        {
            MuteResult.Muted => $"[OBS] Source '{inputName}' muted for {durationSeconds}s.",
            MuteResult.AlreadyMuted => $"[OBS] Source '{inputName}' was already muted, so it was left alone and stays muted.",
            _ => $"[OBS] Source '{inputName}' could not be muted. Is it still in OBS under this name?",
        });
        return result;
    }

    /// <summary>Ends the mutes made here, before OBS can no longer be reached.</summary>
    public async Task ReleaseMutesAsync()
    {
        if (!IsConnected) return;
        try { await _mutes.ReleaseAllAsync().WaitAsync(TimeSpan.FromSeconds(2)).ConfigureAwait(false); }
        catch (TimeoutException) { }
    }

    public async ValueTask DisposeAsync()
    {
        SetAutoConnect(false);
        await ReleaseMutesAsync().ConfigureAwait(false);
        _mutes.Dispose();
        _disposed = true;
        Drop();
    }
}
