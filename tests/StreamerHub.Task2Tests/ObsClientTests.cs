using System.Net;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using StreamerHub.Core.Audio;
using StreamerHub.Core.Obs;
using StreamerHub.Core.Rpc;
using StreamerHub.Core.Twitch;

/// <summary>A small obs-websocket v5 server, enough to start, stop, stream and refuse passwords like OBS does.</summary>
sealed class FakeObs : IDisposable
{
    private readonly HttpListener _listener = new();
    private readonly List<WebSocket> _clients = new();
    private readonly string _password;
    public bool Streaming;
    public long DurationMs;
    public int Subscriptions;
    public int Connections;
    /// <summary>The sources OBS has, and whether each is muted.</summary>
    public readonly System.Collections.Concurrent.ConcurrentDictionary<string, bool> Mutes = new();
    private readonly SemaphoreSlim _sendGate = new(1, 1);

    public FakeObs(int port, string password = "")
    {
        _password = password;
        _listener.Prefixes.Add($"http://127.0.0.1:{port}/");
        _listener.Start();
        _ = Task.Run(AcceptAsync);
    }

    private async Task AcceptAsync()
    {
        while (_listener.IsListening)
        {
            HttpListenerContext ctx;
            try { ctx = await _listener.GetContextAsync(); } catch { return; }
            _ = Task.Run(() => ServeAsync(ctx));
        }
    }

    private static string Hash(string text) => Convert.ToBase64String(SHA256.HashData(Encoding.UTF8.GetBytes(text)));

    private async Task ServeAsync(HttpListenerContext ctx)
    {
        try
        {
            var ws = (await ctx.AcceptWebSocketAsync(null)).WebSocket;
            Interlocked.Increment(ref Connections);
            var hello = new JsonObject { ["rpcVersion"] = 1 };
            if (_password.Length > 0) hello["authentication"] = new JsonObject { ["challenge"] = "ch", ["salt"] = "sa" };
            await SendAsync(ws, 0, hello);
            var buffer = new byte[8192];
            while (ws.State == WebSocketState.Open)
            {
                var got = await ws.ReceiveAsync(buffer, CancellationToken.None);
                if (got.MessageType == WebSocketMessageType.Close) return;
                using var doc = JsonDocument.Parse(buffer.AsMemory(0, got.Count));
                var op = doc.RootElement.GetProperty("op").GetInt32();
                var d = doc.RootElement.GetProperty("d");
                if (op == 1)
                {
                    var auth = d.TryGetProperty("authentication", out var a) ? a.GetString() : null;
                    if (_password.Length > 0 && auth != Hash(Hash(_password + "sa") + "ch"))
                    {
                        await ws.CloseAsync((WebSocketCloseStatus)4009, "Authentication failed.", CancellationToken.None);
                        return;
                    }
                    Subscriptions = d.GetProperty("eventSubscriptions").GetInt32();
                    lock (_clients) _clients.Add(ws);
                    await SendAsync(ws, 2, new JsonObject { ["negotiatedRpcVersion"] = 1 });
                }
                else if (op == 6)
                {
                    var type = d.GetProperty("requestType").GetString();
                    if (type is "GetInputMute" or "SetInputMute")
                    {
                        var data = d.GetProperty("requestData");
                        var name = data.GetProperty("inputName").GetString()!;
                        var found = Mutes.TryGetValue(name, out var muted);
                        if (found && type == "SetInputMute") await SetMuteAsync(name, data.GetProperty("inputMuted").GetBoolean());
                        await SendAsync(ws, 7, new JsonObject
                        {
                            ["requestType"] = type,
                            ["requestId"] = d.GetProperty("requestId").GetString(),
                            ["requestStatus"] = new JsonObject { ["result"] = found, ["code"] = found ? 100 : 600 },
                            ["responseData"] = found && type == "GetInputMute" ? new JsonObject { ["inputMuted"] = muted } : null,
                        });
                        continue;
                    }
                    await SendAsync(ws, 7, new JsonObject
                    {
                        ["requestType"] = type,
                        ["requestId"] = d.GetProperty("requestId").GetString(),
                        ["requestStatus"] = new JsonObject { ["result"] = true, ["code"] = 100 },
                        ["responseData"] = new JsonObject { ["outputActive"] = Streaming, ["outputReconnecting"] = false, ["outputDuration"] = DurationMs },
                    });
                }
            }
        }
        catch { }
    }

    private async Task SendAsync(WebSocket ws, int op, JsonObject d)
    {
        await _sendGate.WaitAsync();
        try { await ws.SendAsync(Encoding.UTF8.GetBytes(new JsonObject { ["op"] = op, ["d"] = d }.ToJsonString()), WebSocketMessageType.Text, true, CancellationToken.None); }
        finally { _sendGate.Release(); }
    }

    /// <summary>A mute change, by the app or by the streamer in OBS. OBS tells every client when it really changed.</summary>
    public async Task SetMuteAsync(string name, bool muted)
    {
        var before = Mutes.TryGetValue(name, out var was) && was;
        Mutes[name] = muted;
        if (before == muted) return;
        WebSocket[] all;
        lock (_clients) all = _clients.Where(c => c.State == WebSocketState.Open).ToArray();
        foreach (var ws in all)
        {
            await SendAsync(ws, 5, new JsonObject
            {
                ["eventType"] = "InputMuteStateChanged",
                ["eventIntent"] = 8,
                ["eventData"] = new JsonObject { ["inputName"] = name, ["inputMuted"] = muted },
            });
        }
    }

    public async Task StreamEventAsync(string state, bool active)
    {
        Streaming = active;
        WebSocket[] all;
        lock (_clients) all = _clients.Where(c => c.State == WebSocketState.Open).ToArray();
        foreach (var ws in all)
        {
            await SendAsync(ws, 5, new JsonObject
            {
                ["eventType"] = "StreamStateChanged",
                ["eventIntent"] = 64,
                ["eventData"] = new JsonObject { ["outputActive"] = active, ["outputState"] = state },
            });
        }
    }

    public void Dispose()
    {
        lock (_clients) foreach (var c in _clients) { try { c.Abort(); } catch { } }
        try { _listener.Stop(); _listener.Close(); } catch { }
    }
}

static class ObsClientTests
{
    private static int FreePort()
    {
        var l = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0);
        l.Start();
        var port = ((IPEndPoint)l.LocalEndpoint).Port;
        l.Stop();
        return port;
    }

    private static async Task Until(Func<bool> ok, string what, int ms = 12000)
    {
        var end = Environment.TickCount64 + ms;
        while (!ok())
        {
            if (Environment.TickCount64 > end) throw new InvalidOperationException("Timed out waiting for: " + what);
            await Task.Delay(20);
        }
    }

    private static void Check(bool ok, string what) { if (!ok) throw new InvalidOperationException(what); }

    private static ObsWebSocketClient Client(int port, string password = "") =>
        New(port, password, () => new ObsAutoDetectResult(false, "", 0, "", false, null));

    private static ObsWebSocketClient New(int port, string password, Func<ObsAutoDetectResult> local)
    {
        var c = new ObsWebSocketClient { RetryDelay = TimeSpan.FromMilliseconds(100), ReadLocalConfig = local };
        c.Configure("127.0.0.1", port, password);
        return c;
    }

    public static async Task ConnectsWhenObsOpensLater()
    {
        var port = FreePort();
        await using var client = Client(port);
        client.SetAutoConnect(true);
        await Task.Delay(400);
        Check(!client.IsConnected, "nothing to connect to yet");
        using var obs = new FakeObs(port);
        await Until(() => client.IsConnected, "connect after OBS opened");
    }

    public static async Task ReconnectsAfterObsRestartsAndStopsWhenTurnedOff()
    {
        var port = FreePort();
        await using var client = Client(port);
        var obs = new FakeObs(port);
        client.SetAutoConnect(true);
        await Until(() => client.IsConnected, "first connect");
        await Task.Delay(400);
        Check(obs.Connections == 1, $"a connected client must not reconnect (saw {obs.Connections})");
        obs.Dispose();
        await Until(() => !client.IsConnected, "drop noticed");
        using var again = new FakeObs(port);
        await Until(() => client.IsConnected, "reconnect");
        client.Disconnect();
        await Task.Delay(500);
        Check(!client.IsConnected, "Disconnect must not be undone by the reconnect loop");
    }

    public static async Task WrongPasswordIsNamedAndLocalConfigFixesIt()
    {
        var port = FreePort();
        using var obs = new FakeObs(port, "new-pass");
        await using var plain = Client(port, "old-pass");
        Check(!await plain.ConnectAsync(), "wrong password must fail");
        Check(plain.LastFailure == ObsConnectFailure.WrongPassword, $"failure was {plain.LastFailure}");

        await using var client = New(port, "old-pass", () => new ObsAutoDetectResult(true, "127.0.0.1", port, "new-pass", true, "x"));
        string? adopted = null;
        client.LocalConfigAdopted += c => adopted = c.Password;
        client.SetAutoConnect(true);
        await Until(() => client.IsConnected, "connect with the password OBS has now");
        Check(adopted == "new-pass", "the new password must be reported so it can be saved");
    }

    public static async Task ReportsStreamStartStopAndStateOnConnect()
    {
        var port = FreePort();
        using var obs = new FakeObs(port);
        await using var client = Client(port);
        var seen = new List<ObsStreamState>();
        client.StreamChanged += s => { lock (seen) seen.Add(s); };
        Check(await client.ConnectAsync(), "connect");
        Check((obs.Subscriptions & 64) != 0, "must subscribe to output events");
        await Until(() => client.Stream.Live == false, "idle state after connect");

        await obs.StreamEventAsync("OBS_WEBSOCKET_OUTPUT_STARTING", false);
        var before = DateTimeOffset.UtcNow;
        await obs.StreamEventAsync("OBS_WEBSOCKET_OUTPUT_STARTED", true);
        await Until(() => client.Stream.Live == true, "live", 1000);
        Check(client.Stream.Fresh, "a start we saw happen is fresh");
        Check(Math.Abs((client.Stream.StartedAt!.Value - before).TotalSeconds) < 1, "start time is now");
        await obs.StreamEventAsync("OBS_WEBSOCKET_OUTPUT_RECONNECTING", false);
        await Task.Delay(100);
        Check(client.Stream.Live == true, "an OBS network hiccup is not the end of the stream");
        await obs.StreamEventAsync("OBS_WEBSOCKET_OUTPUT_STOPPED", false);
        await Until(() => client.Stream.Live == false, "stopped");

        // The app opened in the middle of a stream
        obs.Streaming = true;
        obs.DurationMs = 60_000;
        await using var late = Client(port);
        Check(await late.ConnectAsync(), "late connect");
        await Until(() => late.Stream.Live == true, "live on connect");
        Check(!late.Stream.Fresh, "a stream already running is not fresh");
        var age = (DateTimeOffset.UtcNow - late.Stream.StartedAt!.Value).TotalSeconds;
        Check(age is > 58 and < 63, $"start worked out from the duration ({age}s)");
        obs.Dispose();
        await Until(() => late.Stream.Live == null, "unknown once OBS is gone");
    }

    private static async Task<(FakeObs Obs, ObsWebSocketClient Client)> WithSource(bool muted)
    {
        var port = FreePort();
        var obs = new FakeObs(port);
        obs.Mutes["Discord"] = muted;
        var client = Client(port);
        client.SetAutoConnect(true);
        await Until(() => client.IsConnected, "connect");
        return (obs, client);
    }

    public static async Task MuteLeavesASourceTheStreamerMutedAlone()
    {
        var (obs, client) = await WithSource(muted: true);
        using var _ = obs;
        await using var __ = client;
        await client.MuteInputForDurationAsync("Discord", 1);
        await Task.Delay(1800);
        Check(obs.Mutes["Discord"], "it was muted before, so it must still be muted after the timer");
    }

    public static async Task MuteEndsAfterTheTimerAndOverlapsRunToTheLaterEnd()
    {
        var (obs, client) = await WithSource(muted: false);
        using var _ = obs;
        await using var __ = client;
        await client.MuteInputForDurationAsync("Discord", 1);
        Check(obs.Mutes["Discord"], "muted");
        await client.MuteInputForDurationAsync("Discord", 3);
        await Task.Delay(1900);
        Check(obs.Mutes["Discord"], "the first timer must not end the second mute");
        await Until(() => !obs.Mutes["Discord"], "unmuted at the later end", 3000);
    }

    public static async Task MuteEndsWhenTheStreamerTakesOver()
    {
        var (obs, client) = await WithSource(muted: false);
        using var _ = obs;
        await using var __ = client;
        await client.MuteInputForDurationAsync("Discord", 1);
        await obs.SetMuteAsync("Discord", false);
        await Task.Delay(250);
        await obs.SetMuteAsync("Discord", true);
        await Task.Delay(1700);
        Check(obs.Mutes["Discord"], "the streamer muted it themselves meanwhile, so it must stay muted");
    }

    public static async Task MuteOfAMissingSourceFailsAndSaysSo()
    {
        var (obs, client) = await WithSource(muted: false);
        using var _ = obs;
        await using var __ = client;
        Check((obs.Subscriptions & 8) != 0, "must subscribe to input events, or the streamer unmuting goes unseen");
        Check(await client.MuteInputForDurationAsync("Gone", 1) == MuteResult.Failed, "no such source");
        obs.Mutes["Discord"] = true;
        Check(await client.MuteInputForDurationAsync("Discord", 1) == MuteResult.AlreadyMuted, "already muted");
    }

    public static Task OnlyAMicrophoneFallsBackToTheWindowsOne()
    {
        foreach (var name in new[] { "Mic/Aux", "mic", "My Mic", "Microphone (Shure)", "مايك", "المايكروفون", "الميكروفون" })
            Check(WindowsMicController.LooksLikeMicrophone(name), $"'{name}' is a microphone");
        foreach (var name in new[] { "Discord", "Microsoft Teams", "Friends", "Desktop Audio", "Dynamic music", "أصدقائي" })
            Check(!WindowsMicController.LooksLikeMicrophone(name), $"'{name}' is not a microphone");
        return Task.CompletedTask;
    }

    private sealed class FakeMics : IMicEndpoints
    {
        public readonly System.Collections.Concurrent.ConcurrentDictionary<string, bool> Muted = new();
        public IReadOnlyList<string> ActiveIds() => Muted.Keys.ToArray();
        public bool? IsMuted(string id) => Muted.TryGetValue(id, out var m) ? m : null;
        public bool SetMuted(string id, bool muted) { Muted[id] = muted; return true; }
    }

    /// <summary>Reads the PC's real microphones and changes nothing.</summary>
    public static Task RealMicStateCanBeRead()
    {
        var mics = new WindowsMicEndpoints();
        var ids = mics.ActiveIds();
        Console.WriteLine($"[MICS] {ids.Count} active, {ids.Count(id => mics.IsMuted(id) == true)} muted");
        Check(ids.All(id => mics.IsMuted(id) is not null), "every active microphone must tell whether it is muted");
        return Task.CompletedTask;
    }

    public static async Task WindowsMicsMutedByTheStreamerStayMuted()
    {
        var mics = new FakeMics();
        mics.Muted["main"] = false;
        mics.Muted["webcam"] = true;
        using (var mic = new WindowsMicController(mics))
        {
            Check(await mic.MuteForDurationAsync(1) == MuteResult.Muted, "muted");
            Check(mics.Muted["main"] && mics.Muted["webcam"], "both muted now");
            await Until(() => !mics.Muted["main"], "main back on", 3000);
            Check(mics.Muted["webcam"], "the one the streamer had muted stays muted");

            // The streamer turns it on and off again while the timer runs: theirs from then on
            await mic.MuteForDurationAsync(2);
            mics.Muted["main"] = false;
            await Task.Delay(800);
            mics.Muted["main"] = true;
            await Task.Delay(1900);
            Check(mics.Muted["main"], "the streamer muted it, so it stays muted");
            Check(await mic.MuteForDurationAsync(1) == MuteResult.AlreadyMuted, "nothing to do when all are muted");
            mics.Muted["main"] = false;
            await mic.MuteForDurationAsync(600);
        }
        Check(!mics.Muted["main"] && mics.Muted["webcam"], "closing the app ends only its own mute");
    }

    public static async Task MuteIsUndoneAfterObsComesBackAndWhenTheAppCloses()
    {
        var (obs, client) = await WithSource(muted: false);
        await client.MuteInputForDurationAsync("Discord", 1);
        var port = client.Port;
        obs.Dispose();
        await Task.Delay(1500);
        using var again = new FakeObs(port);
        again.Mutes["Discord"] = true; // OBS saves the mute with the scene collection
        await Until(() => !again.Mutes["Discord"], "unmuted once OBS is back");
        await client.MuteInputForDurationAsync("Discord", 600);
        Check(again.Mutes["Discord"], "muted again");
        await client.DisposeAsync();
        await Until(() => !again.Mutes["Discord"], "unmuted when the app closes", 2000);
    }

    private static string Notification(string type, string ev) =>
        "{\"metadata\":{\"message_id\":\"m\",\"message_type\":\"notification\",\"message_timestamp\":\"2026-12-23T10:00:00Z\",\"subscription_type\":\"" + type +
        "\",\"subscription_version\":\"1\"},\"payload\":{\"subscription\":{\"id\":\"s\",\"type\":\"" + type + "\"},\"event\":" + ev + "}}";

    public static async Task EventSubReadsTheTypeTwitchSends()
    {
        await using var es = new TwitchEventSubClient();
        TwitchFollowEvent? follow = null;
        ChannelPointsRedemption? redeem = null;
        string? title = null;
        TwitchStreamLiveEvent? live = null;
        es.FollowReceived += f => follow = f;
        es.ChannelPointsRedeemed += r => redeem = r;
        es.ChannelTitleUpdated += t => title = t;
        es.StreamLiveChanged += l => live = l;

        await es.HandleMessageAsync(Notification("channel.follow", "{\"user_id\":\"7\",\"user_login\":\"ann\",\"user_name\":\"Ann\",\"followed_at\":\"2026-12-23T10:00:00Z\"}"), default);
        Check(follow?.UserLogin == "ann", "a follow must arrive as a follow");
        Check(redeem is null, "a follow must not arrive as a redemption");
        await es.HandleMessageAsync(Notification("channel.update", "{\"title\":\"Hello\"}"), default);
        Check(title == "Hello" && redeem is null, "a title change must arrive as one");
        await es.HandleMessageAsync(Notification("stream.online", "{\"id\":\"1\",\"type\":\"live\",\"started_at\":\"2026-12-23T10:00:00Z\"}"), default);
        Check(live is { Live: true, StartedAt: "2026-12-23T10:00:00Z" }, "stream.online");
        await es.HandleMessageAsync(Notification("stream.offline", "{}"), default);
        Check(live is { Live: false }, "stream.offline");
        await es.HandleMessageAsync(Notification("channel.something_new", "{\"id\":\"1\"}"), default);
        Check(redeem is null, "an unknown event is not a redemption");
        await es.HandleMessageAsync(Notification("channel.channel_points_custom_reward_redemption.add", "{\"id\":\"r1\",\"user_id\":\"7\",\"user_login\":\"ann\",\"user_name\":\"Ann\",\"reward\":{\"id\":\"w\",\"title\":\"Hydrate\",\"cost\":100}}"), default);
        Check(redeem is { RewardTitle: "Hydrate", RewardCost: 100 }, "redemptions still work");
    }
}
