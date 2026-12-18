using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using StreamerHub.Core.Host;
using StreamerHub.Core.Overlay;
using StreamerHub.Core.Panel;
using StreamerHub.Core.Rpc;
using StreamerHub.Core.Storage;
using StreamerHub.Core.Twitch;

using (var release = JsonDocument.Parse("""
{
  "assets": [
    { "name": "StreamerHub-v0.2.3-win-x64.zip", "browser_download_url": "https://github.com/Zeen1th/streamer-hub/releases/download/v0.2.3/StreamerHub-v0.2.3-win-x64.zip" },
    { "name": "StreamerHub-Setup-v0.2.3.exe", "browser_download_url": "https://github.com/Zeen1th/streamer-hub/releases/download/v0.2.3/StreamerHub-Setup-v0.2.3.exe" }
  ]
}
"""))
{
    AssertEqual(
        "https://github.com/Zeen1th/streamer-hub/releases/download/v0.2.3/StreamerHub-Setup-v0.2.3.exe",
        UpdateSupport.SelectInstallerDownloadUrl(release.RootElement),
        "installer asset selection");
    AssertTrue(
        UpdateSupport.BuildInstallerArguments(@"R:\Apps\Streamer Hub").Contains("/DIR=\"R:\\Apps\\Streamer Hub\"", StringComparison.Ordinal),
        "installer targets the running app directory");
}

// First Chatter panel: pairing codes are unambiguous and the right length
{
    var code = FirstBoardClient.GenerateCode(new Random(1));
    AssertEqual(10, code.Length, "pairing code length");
    AssertTrue(code.All(c => FirstBoardClient.CodeAlphabet.Contains(c)), "pairing code alphabet");

    // "Paired" means a code AND a channel the Worker acknowledged, never a code alone
    AssertTrue(FirstBoardClient.IsPaired("ABCD2345JK", "42"), "a code plus a known channel is paired");
    AssertTrue(!FirstBoardClient.IsPaired("ABCD2345JK", null), "a code alone is not paired");
    AssertTrue(!FirstBoardClient.IsPaired("", "42"), "a channel alone is not paired");
}

// Raider clip sub-action: which clip is picked and how it is played
{
    var now = new DateTimeOffset(2026, 10, 16, 12, 0, 0, TimeSpan.Zero);
    TwitchClipInfo Clip(string id, double seconds, int views, int daysAgo) =>
        new(id, $"clip {id}", seconds, views, now.AddDays(-daysAgo), "viewer", "Raider", null);
    var clips = new List<TwitchClipInfo>
    {
        Clip("long-hit", 55, 900, 3),
        Clip("short-top", 20, 400, 10),
        Clip("short-new", 12, 50, 1),
        Clip("short-mid", 25, 100, 5),
    };

    AssertEqual("short-top", ClipSelector.Pick(clips, "top", 30)!.Id, "top picks the most viewed clip that fits the cap");
    AssertEqual("short-new", ClipSelector.Pick(clips, "recent", 30)!.Id, "recent picks the newest clip that fits the cap");
    AssertEqual("long-hit", ClipSelector.Pick(clips, "top", 60)!.Id, "a longer cap lets the long clip win");
    AssertEqual("long-hit", ClipSelector.Pick(new[] { clips[0] }, "random", 30)!.Id, "when nothing fits, any clip is used");
    AssertTrue(ClipSelector.Pick(Array.Empty<TwitchClipInfo>(), "top", 30) is null, "no clips picks nothing");
    var seen = new HashSet<string>();
    var rng = new Random(7);
    for (var i = 0; i < 60; i++) seen.Add(ClipSelector.Pick(clips, "random", 30, rng)!.Id);
    AssertEqual(3, seen.Count, "random only uses clips that fit the cap, and reaches all of them");

    AssertEqual(now.AddDays(-7), ClipSelector.PeriodStart("week", now)!.Value, "week window");
    AssertEqual(now.AddDays(-30), ClipSelector.PeriodStart(null, now)!.Value, "month is the default window");
    AssertTrue(ClipSelector.PeriodStart("all", now) is null, "all time has no start");

    AssertEqual(
        "https://clips-media-assets2.twitch.tv/AT-cm%7C123.mp4",
        ClipSelector.DirectVideoUrl("https://clips-media-assets2.twitch.tv/AT-cm%7C123-preview-480x272.jpg"),
        "legacy thumbnail maps to the mp4");
    AssertTrue(
        ClipSelector.DirectVideoUrl("https://static-cdn.jtvnw.net/twitch-clips-thumbnails-prod/Slug/abc/preview.jpg") is null,
        "unknown thumbnail shapes fall back to the embedded player");
    AssertTrue(ClipSelector.DirectVideoUrl(null) is null, "no thumbnail, no direct video");
    AssertEqual(
        "https://cdn.example/clip/landscape/1080.mp4?sig=abc&token=%7B%22a%22%3A1%7D",
        ClipVideoResolver.BestVideoUrl("""
        [{"data":{"clip":{"playbackAccessToken":{"signature":"abc","value":"{\"a\":1}"},"videoQualities":[
          {"quality":"360","sourceURL":"https://cdn.example/clip/landscape/360.mp4"},
          {"quality":"1080","sourceURL":"https://cdn.example/clip/landscape/1080.mp4"},
          {"quality":"720","sourceURL":"https://cdn.example/clip/landscape/720.mp4"}]}}}]
        """),
        "best quality file is chosen and signed");
    AssertTrue(ClipVideoResolver.BestVideoUrl("""[{"data":{"clip":null}}]""") is null, "a clip with no access token has no best file");
    AssertEqual("show-clip", Kind(ChatOverlayProtocol.ShowClip(new { clipId = "x" })), "show-clip envelope kind");
}

// Counter "set to a number" command: survives a save and load, and counters saved before it existed load as off
{
    var withSet = new Counter { Id = "c1", Name = "Deaths", Commands = new CounterConfig { Set = new CounterSetCommandConfig { Enabled = true, CommandName = "set", Permission = "broadcaster", CooldownSeconds = 5 } } };
    var reloaded = JsonSerializer.Deserialize<Counter>(JsonSerializer.Serialize(withSet, Json.Options), Json.Options)!;
    AssertTrue(reloaded.Commands.Set.Enabled, "set command stays enabled after a round trip");
    AssertEqual("set", reloaded.Commands.Set.CommandName, "set command name after a round trip");
    AssertEqual("broadcaster", reloaded.Commands.Set.Permission, "set command rank after a round trip");
    AssertEqual(5, reloaded.Commands.Set.CooldownSeconds, "set command cooldown after a round trip");

    var old = JsonSerializer.Deserialize<Counter>("""{"id":"c0","name":"Old","count":3,"commands":{"increase":{"commandName":"deaths","permission":"everyone","cooldownSeconds":10}}}""", Json.Options)!;
    AssertTrue(!old.Commands.Set.Enabled, "a counter saved before the set command existed has it off");
    AssertEqual("mod", old.Commands.Set.Permission, "the set command is mods-only until chosen otherwise");
}

// Pictures: a dedicated image source shows them alone; the chat overlay shows them only when there is none
{
    var imageRoot = Path.Combine(Path.GetTempPath(), $"streamer-hub-images-{Guid.NewGuid():N}");
    Directory.CreateDirectory(imageRoot);
    try
    {
        await using var imageServer = new ChatOverlayServer(imageRoot, new ChatOverlaySettings(), preferredPort: 0);
        await imageServer.StartAsync();

        var inbox = new Dictionary<ClientWebSocket, List<string>>();
        ClientWebSocket Listen(ClientWebSocket client)
        {
            // A background reader keeps every message; "nothing arrived" is then a plain check, not a cancelled read
            // (cancelling a read aborts a ClientWebSocket).
            var kinds = new List<string>();
            inbox[client] = kinds;
            _ = Task.Run(async () =>
            {
                var buffer = new byte[16 * 1024];
                try
                {
                    while (client.State == WebSocketState.Open)
                    {
                        var result = await client.ReceiveAsync(buffer, CancellationToken.None);
                        if (result.MessageType == WebSocketMessageType.Close) break;
                        lock (kinds) kinds.Add(Kind(Encoding.UTF8.GetString(buffer, 0, result.Count)));
                    }
                }
                catch (WebSocketException)
                {
                }
            });
            return client;
        }
        async Task<ClientWebSocket> ConnectAsync(string query)
        {
            var client = new ClientWebSocket();
            await client.ConnectAsync(new Uri(imageServer.WebSocketUrl + query), CancellationToken.None);
            for (var i = 0; i < 5; i++) await ReceiveAsync(client); // app-version, hello, settings, disconnected, platforms
            return Listen(client);
        }
        async Task<bool> GotAsync(ClientWebSocket client, string kind)
        {
            await Task.Delay(500);
            var kinds = inbox[client];
            lock (kinds) return kinds.Remove(kind);
        }

        using var chatOverlay = await ConnectAsync(string.Empty);
        await imageServer.PublishShowImageAsync(new { imageUrl = "x" });
        AssertTrue(await GotAsync(chatOverlay, "show-image"), "with no image source, the chat overlay shows the picture");

        using var imageSource = await ConnectAsync("?target=image-overlay");
        await imageServer.PublishShowImageAsync(new { imageUrl = "x" });
        AssertTrue(await GotAsync(imageSource, "show-image"), "the image source shows the picture");
        AssertTrue(!await GotAsync(chatOverlay, "show-image"), "the chat overlay does not draw it a second time");

        // Clips: the image source stands in until a dedicated clip source connects, then only that one plays them
        await imageServer.PublishShowClipAsync(new { clipId = "c" });
        AssertTrue(await GotAsync(imageSource, "show-clip"), "with no clip source, the image source plays the clip");
        AssertTrue(!await GotAsync(chatOverlay, "show-clip"), "the chat overlay never plays clips");

        using var clipSource = await ConnectAsync("?target=clip-overlay");
        await imageServer.PublishShowClipAsync(new { clipId = "c" });
        AssertTrue(await GotAsync(clipSource, "show-clip"), "the clip source plays the clip");
        AssertTrue(!await GotAsync(imageSource, "show-clip"), "the image source does not play it a second time");

        // Viewer video requests: only the image source plays them, and it reports back when one ends
        AssertTrue(imageServer.HasImageOverlayClient, "an image source is connected");
        await imageServer.PublishShowVideoAsync(new { requestId = "r1", videoId = "dQw4w9WgXcQ" });
        AssertTrue(await GotAsync(imageSource, "show-video"), "the image source plays the requested video");
        AssertTrue(!await GotAsync(chatOverlay, "show-video"), "the chat overlay never plays requested videos");
        AssertTrue(!await GotAsync(clipSource, "show-video"), "the clip source never plays requested videos");
        await imageServer.PublishStopVideoAsync("r1");
        AssertTrue(await GotAsync(imageSource, "stop-video"), "the image source is told to stop the video");

        var ended = new TaskCompletionSource<(string, string)>(TaskCreationOptions.RunContinuationsAsynchronously);
        imageServer.VideoEnded += (id, reason) =>
        {
            ended.TrySetResult((id, reason));
            return Task.CompletedTask;
        };
        await imageSource.SendAsync(Encoding.UTF8.GetBytes("{\"kind\":\"video-ended\",\"requestId\":\"r1\",\"reason\":\"cutoff\"}"), WebSocketMessageType.Text, true, CancellationToken.None);
        var got = await ended.Task.WaitAsync(TimeSpan.FromSeconds(5));
        AssertEqual(("r1", "cutoff"), got, "video-ended from the overlay reaches the host with its reason");

        // Viewer clip requests: their own source only (not the shoutout clip or picture source), and it reports back
        AssertTrue(!imageServer.HasClipRequestOverlayClient, "no clip request source is connected yet");
        await imageServer.PublishShowClipRequestAsync(new { requestId = "q1", clipId = "SomeClipSlug" });
        AssertTrue(!await GotAsync(clipSource, "show-clip-request"), "the shoutout clip source never plays requested clips");
        AssertTrue(!await GotAsync(imageSource, "show-clip-request"), "the image source never plays requested clips");
        using var clipRequestSource = await ConnectAsync("?target=clip-request-overlay");
        AssertTrue(imageServer.HasClipRequestOverlayClient, "a clip request source is connected");
        await imageServer.PublishShowClipRequestAsync(new { requestId = "q1", clipId = "SomeClipSlug" });
        AssertTrue(await GotAsync(clipRequestSource, "show-clip-request"), "the clip request source plays the requested clip");
        AssertTrue(!await GotAsync(clipSource, "show-clip-request"), "the shoutout clip source still does not");
        await imageServer.PublishShowClipAsync(new { clipId = "c" });
        AssertTrue(!await GotAsync(clipRequestSource, "show-clip"), "shoutout clips never go to the clip request source");
        AssertTrue(await GotAsync(clipSource, "show-clip"), "shoutout clips still go to the clip source");
        await imageServer.PublishStopClipRequestAsync("q1");
        AssertTrue(await GotAsync(clipRequestSource, "stop-clip-request"), "the clip request source is told to stop");

        var clipEnded = new TaskCompletionSource<(string, string)>(TaskCreationOptions.RunContinuationsAsynchronously);
        imageServer.ClipRequestEnded += (id, reason) =>
        {
            clipEnded.TrySetResult((id, reason));
            return Task.CompletedTask;
        };
        await clipRequestSource.SendAsync(Encoding.UTF8.GetBytes("{\"kind\":\"clip-request-ended\",\"requestId\":\"q1\",\"reason\":\"ended\"}"), WebSocketMessageType.Text, true, CancellationToken.None);
        AssertEqual(("q1", "ended"), await clipEnded.Task.WaitAsync(TimeSpan.FromSeconds(5)), "clip-request-ended reaches the host");
    }
    finally
    {
        try { Directory.Delete(imageRoot, recursive: true); } catch { }
    }
}

// Viewer clip requests: one clip looked up by its slug
{
    AssertTrue(ClipLookup.IsValidSlug("AwkwardHelplessSalamanderSwiftRage"), "old CamelCase slugs are valid");
    AssertTrue(ClipLookup.IsValidSlug("BrightTenderOkapiKappa-x9Yz_AbCdEf12"), "new slugs with - and _ are valid");
    AssertTrue(!ClipLookup.IsValidSlug("bad slug"), "spaces are not valid");
    AssertTrue(!ClipLookup.IsValidSlug("../etc"), "paths are not valid");
    AssertTrue(!ClipLookup.IsValidSlug(null), "nothing is not valid");

    var (clip, broadcasterId) = ClipLookup.ParseFirst("""
    {"data":[{"id":"FunnySlug-abc","url":"https://clips.twitch.tv/FunnySlug-abc","broadcaster_id":"1234","broadcaster_name":"ProGamer",
      "creator_name":"ClipFan","title":"Clutch 1v4","view_count":321,"created_at":"2026-11-02T20:15:00Z",
      "thumbnail_url":"https://clips-media-assets2.twitch.tv/x-preview-480x272.jpg","duration":28.6}],"pagination":{}}
    """);
    AssertEqual("FunnySlug-abc", clip!.Id, "clip id");
    AssertEqual("Clutch 1v4", clip.Title, "clip title");
    AssertEqual(28.6, clip.DurationSeconds, "clip length");
    AssertEqual("ProGamer", clip.BroadcasterName, "clip channel");
    AssertEqual("ClipFan", clip.CreatorName, "who made the clip");
    AssertEqual("1234", broadcasterId, "channel id for the own-channel check");
    AssertTrue(ClipLookup.ParseFirst("{\"data\":[],\"pagination\":{}}").Clip is null, "a deleted clip gives no clip");
    AssertTrue(ClipLookup.ParseFirst("{}").Clip is null, "an odd answer gives no clip");
}

// Streamer chat slash commands: parsing, durations
{
    var timeout = ChatCommandProcessor.Parse("/to @Bob 10m spamming links");
    AssertTrue(timeout is not null, "slash command parses");
    AssertEqual("to", timeout!.Name, "slash command name");
    AssertEqual(4, timeout.Args.Count, "slash command args");
    AssertEqual("@Bob", timeout.Args[0], "slash command first arg");
    AssertTrue(ChatCommandProcessor.Parse("hello world") is null, "plain text is not a command");
    AssertTrue(ChatCommandProcessor.Parse("//wave") is null, "double slash is plain text");
    AssertTrue(ChatCommandProcessor.Parse("/ ") is null, "a lone slash is plain text");
    AssertEqual("clear", ChatCommandProcessor.Parse("  /CLEAR  ")!.Name, "command names are case-insensitive");
    AssertEqual(90, ChatCommandProcessor.ParseDuration("90"), "plain seconds");
    AssertEqual(600, ChatCommandProcessor.ParseDuration("10m"), "minutes");
    AssertEqual(7200, ChatCommandProcessor.ParseDuration("2h"), "hours");
    AssertEqual(86400, ChatCommandProcessor.ParseDuration("1d"), "days");
    AssertTrue(ChatCommandProcessor.ParseDuration("abc") is null, "garbage is not a duration");
    AssertTrue(ChatCommandProcessor.ParseDuration("0") is null, "zero is not a duration");
    AssertEqual(14 * 24 * 60 * 60, ChatCommandProcessor.ParseDuration("999d"), "durations are capped at 14 days");
    AssertEqual("10m", ChatCommandProcessor.FormatDuration(600), "format minutes");
    AssertEqual("bob", ChatCommandProcessor.CleanUser("@bob,"), "usernames are cleaned");
}

// Gifted subs from USERNOTICE lines
{
    const string tail = " :tmi.twitch.tv USERNOTICE #channel";
    AssertTrue(TwitchUsernoticeParser.TryParseGift("@display-name=Alice;id=g1;login=alice;msg-id=subgift;msg-param-recipient-display-name=Bob;msg-param-sub-plan=2000;msg-param-sender-count=7" + tail, out var single), "single gift parses");
    AssertEqual("Alice", single!.GifterName, "gifter name");
    AssertEqual(1, single.Count, "single gift count");
    AssertEqual("Bob", single.RecipientName, "recipient");
    AssertEqual("2000", single.Tier, "tier");
    AssertEqual(7, single.TotalGifted, "total gifted");

    AssertTrue(TwitchUsernoticeParser.TryParseGift("@display-name=Dana;id=m1;login=dana;msg-id=submysterygift;msg-param-mass-gift-count=5;msg-param-sub-plan=1000;msg-param-community-gift-id=c9" + tail, out var bundle), "bundle parses");
    AssertEqual(5, bundle!.Count, "bundle count");

    AssertTrue(!TwitchUsernoticeParser.TryParseGift("@display-name=Dana;id=s1;login=dana;msg-id=subgift;msg-param-recipient-display-name=Eve;msg-param-community-gift-id=c9" + tail, out _), "per-recipient notices of a bundle are skipped");
    AssertTrue(TwitchUsernoticeParser.TryParseGift("@display-name=ananonymousgifter;id=a1;login=ananonymousgifter;msg-id=anonsubmysterygift;msg-param-mass-gift-count=10" + tail, out var anon), "anonymous bundle parses");
    AssertTrue(anon!.Anonymous && anon.GifterName == "Anonymous" && anon.Count == 10, "anonymous gifts are hidden");
    AssertTrue(!TwitchUsernoticeParser.TryParseGift("@display-name=Zed;id=r1;login=zed;msg-id=raid" + tail, out _), "other notices are not gifts");
    AssertTrue(TwitchUsernoticeParser.TryParseGift("@display-name=Sp\\sace;id=g2;login=space;msg-id=subgift;msg-param-recipient-display-name=A\\sB" + tail, out var spaced) && spaced!.GifterName == "Sp ace" && spaced.RecipientName == "A B", "escaped spaces in names are decoded");
}

// 7TV: global and channel sets share one reader
{
    using var set = JsonDocument.Parse("""{ "emotes": [ { "id": "01ABC", "name": "KEKW" }, { "id": "", "name": "bad" }, { "name": "noid" } ] }""");
    var map = new Dictionary<string, string>();
    StreamerHub.Core.Twitch.EmoteRegistry.AddSevenTvEmotes(set.RootElement, map);
    AssertEqual(1, map.Count, "only complete 7TV emotes are kept");
    AssertEqual("https://cdn.7tv.app/emote/01ABC/2x.webp", map["KEKW"], "7TV emote url");
}

// Twitch category search: box art template filled in, empty art becomes null
{
    using var search = JsonDocument.Parse("""{"data":[{"id":"516575","name":"VALORANT","box_art_url":"https://x/{width}x{height}.jpg"},{"id":"27471","name":"Minecraft","box_art_url":""}]}""");
    var cats = TwitchIrcClient.ParseCategorySearch(search.RootElement);
    AssertEqual(2, cats.Count, "both categories are parsed");
    AssertEqual(new TwitchCategory("516575", "VALORANT", "https://x/52x72.jpg"), cats[0], "box art size template is filled in");
    AssertEqual<string?>(null, cats[1].BoxArtUrl, "empty box art becomes null");
}

// Several bot accounts: the first is Main, each starts off the leaderboard, removing Main promotes the next
{
    var botsRoot = Path.Combine(Path.GetTempPath(), $"streamer-hub-bots-{Guid.NewGuid():N}");
    Directory.CreateDirectory(botsRoot);
    try
    {
        var file = Path.Combine(botsRoot, "settings.json");
        using (var store = new SettingsStore(file))
        {
            AssertEqual(string.Empty, store.MainBot, "no bot, no Main");
            store.AddBot("@First_Bot");
            store.AddBot("second_bot");
            store.AddBot("FIRST_BOT");
            AssertEqual(2, store.Bots.Count, "a bot added twice is kept once");
            AssertEqual("first_bot", store.MainBot, "the first bot becomes Main");
            AssertTrue(store.Bots.All(b => !b.ShowOnLeaderboard), "bots start off the leaderboard");

            AssertTrue(store.SetBotShowOnLeaderboard("second_bot", true), "leaderboard switch on");
            AssertTrue(store.SetMainBot("SECOND_BOT"), "Main can move");
            AssertEqual("second_bot", store.MainBot, "Main moved");
            AssertTrue(!store.SetMainBot("nobody"), "an unknown bot cannot be Main");
            store.Flush();
        }
        using (var reloaded = new SettingsStore(file))
        {
            AssertEqual(2, reloaded.Bots.Count, "bots survive a restart");
            AssertTrue(reloaded.Bots.Single(b => b.Login == "second_bot").ShowOnLeaderboard, "leaderboard switch survives a restart");
            reloaded.RemoveBot("second_bot");
            AssertEqual("first_bot", reloaded.MainBot, "removing Main promotes the next bot");
            reloaded.RemoveBot("first_bot");
            AssertEqual(string.Empty, reloaded.MainBot, "no bots left, no Main");
        }
    }
    finally
    {
        try { Directory.Delete(botsRoot, true); } catch { }
    }
}

// Settings survive a damaged or missing settings.json (crash or power cut mid-write)
{
    var recoveryRoot = Path.Combine(Path.GetTempPath(), $"streamer-hub-recovery-{Guid.NewGuid():N}");
    Directory.CreateDirectory(recoveryRoot);
    try
    {
        var file = Path.Combine(recoveryRoot, "settings.json");
        using (var first = new SettingsStore(file))
        {
            first.SaveCounter(new Counter { Id = "c1", Name = "Deaths", Count = 7 });
            first.Flush();
            first.SetLanguage("ar");
            first.Flush(); // second write keeps the first as the last good copy
        }
        AssertTrue(File.Exists(file + ".bak"), "a last good copy is kept");
        AssertTrue(Directory.GetFiles(Path.Combine(recoveryRoot, "backups"), "settings-*.json").Length == 1, "a snapshot is taken once there is data");

        // damaged settings.json: restored from the backup, damaged copy kept, one-shot notice
        File.WriteAllText(file, "{ \"counters\": [ { \"id\": \"c1\", \"na");
        using (var restored = new SettingsStore(file))
        {
            AssertEqual(1, restored.Counters.Count, "counters restored from backup");
            AssertEqual(7, restored.Counters[0].Count, "counter value restored");
            var notice = restored.TakeRecoveryNotice();
            AssertTrue(notice is not null, "restore is reported");
            AssertEqual("settings.json.bak", notice!.RestoredFrom, "restored from the last good copy");
            AssertTrue(notice.SavedAs is not null && notice.SavedAs.StartsWith("settings.corrupt-"), "damaged file is kept aside");
            AssertTrue(File.Exists(Path.Combine(recoveryRoot, notice.SavedAs!)), "damaged copy exists");
            AssertTrue(restored.TakeRecoveryNotice() is null, "the notice is reported once");
        }
        AssertTrue(File.ReadAllText(file).Contains("\"counters\""), "settings.json is valid again");

        // missing settings.json: restored silently from the backup
        File.Delete(file);
        using (var missing = new SettingsStore(file))
        {
            AssertEqual(1, missing.Counters.Count, "counters restored when the file is gone");
            var notice = missing.TakeRecoveryNotice();
            AssertTrue(notice is not null && notice.RestoredFrom is not null && notice.SavedAs is null, "missing file restored without a damaged copy");
        }

        // nothing to restore from: starts empty but keeps the damaged file and says so
        var lonely = Path.Combine(recoveryRoot, "lonely");
        Directory.CreateDirectory(lonely);
        File.WriteAllText(Path.Combine(lonely, "settings.json"), "not json at all");
        using (var empty = new SettingsStore(Path.Combine(lonely, "settings.json")))
        {
            AssertEqual(0, empty.Counters.Count, "no data to restore");
            var notice = empty.TakeRecoveryNotice();
            AssertTrue(notice is not null && notice.RestoredFrom is null && notice.SavedAs is not null, "unreadable file is reported");
            AssertTrue(File.Exists(Path.Combine(lonely, notice!.SavedAs!)), "unreadable file is kept");
        }

        // listing and restoring backups on demand (the Settings > Backups card)
        using (var manual = new SettingsStore(file))
        {
            manual.SaveCounter(new Counter { Id = "c2", Name = "Wins", Count = 1 });
            manual.Flush(); // main now has 2 counters; the backup and snapshot hold 1
            var backups = manual.ListBackups();
            AssertTrue(backups.Count >= 2, "backup and snapshot are listed");
            AssertTrue(backups.All(b => b.Counters == 1), "listed copies report their contents");
            AssertTrue(backups.Any(b => b.Kind == "last") && backups.Any(b => b.Kind == "snapshot"), "kinds are reported");
            AssertTrue(!manual.RestoreBackup("../settings.json", out var traversalError) && traversalError == "BACKUP NOT FOUND", "unknown names are rejected");
            AssertTrue(!manual.RestoreBackup(Path.Combine(recoveryRoot, "settings.json"), out _), "paths are rejected");

            var snapshot = backups.First(b => b.Kind == "snapshot");
            AssertTrue(manual.RestoreBackup(snapshot.Name, out var restoreError) && restoreError is null, "restore succeeds");
            AssertEqual(1, manual.Counters.Count, "restored settings are live");
            AssertTrue(Directory.GetFiles(Path.Combine(recoveryRoot, "backups"), "before-restore-*.json").Length == 1, "the previous settings are kept before restoring");
            AssertTrue(manual.ListBackups().Any(b => b.Kind == "before-restore" && b.Counters == 2), "the previous settings can be restored again");
        }
        using (var reopened = new SettingsStore(file))
        {
            AssertEqual(1, reopened.Counters.Count, "the restore survives a restart");
        }

        // Step fields the host does not mirror (the Smart Timeout shield) survive a save and a restart
        {
            var stepJson = """{"id":"s1","type":"moderation","modProtectedRoles":["vip","lead_moderator"],"modProtectedUsers":["bob"],"modProtectedMessage":"no"}""";
            var step = JsonSerializer.Deserialize<SequenceStep>(stepJson, Json.Options)!;
            var again = JsonSerializer.Serialize(step, Json.Options);
            AssertTrue(again.Contains("\"modProtectedUsers\":[\"bob\"]") && again.Contains("lead_moderator") && again.Contains("\"modProtectedMessage\":\"no\""), "the timeout shield is kept when the host saves a step");

            // The "Timeout Anyone" sequence keeps its shielded viewers across a restart
            using (var store = new SettingsStore(file))
            {
                store.SaveSequence(new CommandSequence { Id = "timeout-anyone", Name = "Timeout Anyone", Steps = new List<SequenceStep> { step } });
                store.Flush();
            }
            using (var reopened = new SettingsStore(file))
            {
                var kept = reopened.Sequences.First(s => s.Id == "timeout-anyone").Steps[0];
                var keptJson = JsonSerializer.Serialize(kept, Json.Options);
                AssertTrue(keptJson.Contains("\"modProtectedUsers\":[\"bob\"]"), "shielded viewers in a timeout step survive a restart");
            }
        }

        // Settings > System > Reset everything: backed up first, logins kept, everything else back to default
        using (var resetting = new SettingsStore(file))
        {
            resetting.SetTwitch(new TwitchSettings { ClientId = "my-client" });
            resetting.SaveCounter(new Counter { Id = "c3", Name = "Deaths", Count = 9 });
            resetting.Flush();
            var countersBefore = resetting.Counters.Count;
            var web = new Dictionary<string, string> { ["streamer-hub-stats"] = "{\"wins\":3}" };
            AssertTrue(resetting.ResetToDefaults(web, out var resetError) && resetError is null, "reset succeeds");
            AssertEqual(0, resetting.Counters.Count, "counters are gone after the reset");
            AssertEqual("my-client", resetting.Twitch.ClientId, "the Twitch login is kept");
            AssertTrue(resetting.ListBackups().Any(b => b.Kind == "before-restore" && b.Counters == countersBefore), "the settings before the reset can be restored");
            var webBackup = Directory.GetFiles(Path.Combine(recoveryRoot, "backups"), "before-reset-web-*.json").Single();
            AssertTrue(File.ReadAllText(webBackup).Contains("streamer-hub-stats"), "the page's stats are backed up too");
        }
        using (var afterReset = new SettingsStore(file))
        {
            AssertEqual(0, afterReset.Counters.Count, "the reset survives a restart");
            AssertEqual("my-client", afterReset.Twitch.ClientId, "the Twitch login survives the reset and a restart");
        }

        // Leaderboard backup: stats.json + .bak, daily snapshots, before-reset copies, reset moves the file aside
        {
            var statsRoot = Path.Combine(recoveryRoot, "stats");
            var day = new DateTime(2026, 11, 1, 12, 0, 0);
            var stats = new StatsBackupStore(statsRoot, () => day);
            string Payload(int users, int marker) => "{\"allTime\":{" + string.Join(",", Enumerable.Range(0, users).Select(i => $"\"u{i}\":{{\"login\":\"u{i}\",\"messages\":{marker}}}")) + "},\"lastActivity\":" + marker + "}";

            AssertEqual<string?>(null, stats.Load(), "nothing saved yet");
            AssertTrue(stats.Save(Payload(3, 1), "save", out var saveError) && saveError is null, "stats save succeeds");
            AssertEqual(Payload(3, 1), stats.Load(), "stats round trip");
            AssertTrue(File.Exists(Path.Combine(statsRoot, "stats.json")), "stats.json is written next to settings");
            AssertTrue(!File.Exists(Path.Combine(statsRoot, "stats.json.tmp")), "no temp file is left behind");

            AssertTrue(stats.Save(Payload(4, 2), "save", out _), "second save");
            AssertTrue(File.Exists(Path.Combine(statsRoot, "stats.json.bak")), "the previous copy is kept as .bak");
            File.WriteAllText(Path.Combine(statsRoot, "stats.json"), "{ broken");
            AssertEqual(Payload(3, 1), stats.Load(), "a corrupt main file falls back to .bak");
            File.WriteAllText(Path.Combine(statsRoot, "stats.json.bak"), "also broken");
            AssertTrue(stats.Load()?.Contains("\"u3\"") == true, "both damaged: the newest daily snapshot is used");
            AssertTrue(stats.Save(Payload(4, 3), "save", out _), "saving over a corrupt main works");
            AssertTrue(File.ReadAllText(Path.Combine(statsRoot, "stats.json.bak")) == "also broken", "a damaged main never replaces .bak");

            // one snapshot per day, last 7 kept
            for (var d = 0; d < 10; d++)
            {
                day = new DateTime(2026, 11, 1, 12, 0, 0).AddDays(d);
                AssertTrue(stats.Save(Payload(2, 10 + d), "save", out _), "daily save " + d);
            }
            var daily = Directory.GetFiles(Path.Combine(statsRoot, "backups"), "stats-2*.json").Select(Path.GetFileName).OrderBy(n => n, StringComparer.Ordinal).ToList();
            AssertEqual(7, daily.Count, "only the last 7 daily snapshots are kept");
            AssertEqual("stats-20261110.json", daily.Last(), "the newest daily snapshot is kept");
            AssertEqual("stats-20261104.json", daily.First(), "older daily snapshots are dropped");
            AssertTrue(stats.List().Count(b => b.Kind == "daily") == 7 && stats.List().All(b => b.Users > 0), "snapshots are listed with their user count");

            // before-reset copies: last 5, the live file is untouched
            var liveBefore = File.ReadAllText(Path.Combine(statsRoot, "stats.json"));
            for (var r = 0; r < 7; r++)
            {
                day = new DateTime(2026, 12, 1, 12, 0, r);
                AssertTrue(stats.Save(Payload(2, 100 + r), "reset", out _), "reset copy " + r);
            }
            AssertEqual(5, Directory.GetFiles(Path.Combine(statsRoot, "backups"), "stats-before-reset-2*.json").Length, "the last 5 before-reset copies are kept");
            AssertEqual(liveBefore, File.ReadAllText(Path.Combine(statsRoot, "stats.json")), "a reset copy does not replace the live file");

            // restore returns the snapshot's JSON; unknown names and paths are refused
            var firstDaily = "backups/" + daily.First();
            AssertTrue(stats.Restore(firstDaily, out var restoredJson, out _) && restoredJson!.Contains("\"u1\""), "a snapshot can be restored");
            AssertTrue(!stats.Restore("../settings.json", out _, out var badName) && badName == "BACKUP NOT FOUND", "unknown names are refused");

            // oversized and invalid payloads are refused
            var big = "{\"allTime\":{},\"pad\":\"" + new string('x', StatsBackupStore.MaxBytes) + "\"}";
            AssertTrue(!stats.Save(big, "save", out var bigError) && bigError == "TOO LARGE", "an oversized payload is refused");
            AssertTrue(!stats.Save("not json", "save", out _) && !stats.Save("[1,2]", "save", out _) && !stats.Save("", "save", out _), "invalid payloads are refused");
            AssertEqual(liveBefore, File.ReadAllText(Path.Combine(statsRoot, "stats.json")), "refused payloads leave the live file alone");

            // Reset everything moves stats.json and .bak aside
            var statsSettings = Path.Combine(statsRoot, "settings.json");
            using (var resetStore = new SettingsStore(statsSettings))
            {
                AssertTrue(File.Exists(Path.Combine(statsRoot, "stats.json")), "stats.json exists before the reset");
                AssertTrue(resetStore.ResetToDefaults(null, out var statsResetError) && statsResetError is null, "reset with stats succeeds");
            }
            AssertTrue(!File.Exists(Path.Combine(statsRoot, "stats.json")) && !File.Exists(Path.Combine(statsRoot, "stats.json.bak")), "reset moves stats.json and .bak away");
            AssertEqual(1, Directory.GetFiles(Path.Combine(statsRoot, "backups"), "stats-before-reset-everything-*.json").Length, "reset keeps the stats in backups");
            AssertTrue(new StatsBackupStore(statsRoot, () => day).List().Any(b => b.Kind == "before-reset-everything"), "the reset copy is listed");
        }

        // a first run is not a problem
        var fresh = Path.Combine(recoveryRoot, "fresh", "settings.json");
        using (var firstRun = new SettingsStore(fresh))
        {
            AssertTrue(firstRun.TakeRecoveryNotice() is null, "first run has no recovery notice");
        }
    }
    finally
    {
        try { Directory.Delete(recoveryRoot, recursive: true); } catch { }
    }
}

// Command profiles: migration, switching, delete rules, reset
{
    var profRoot = Path.Combine(Path.GetTempPath(), $"streamer-hub-profiles-{Guid.NewGuid():N}");
    Directory.CreateDirectory(profRoot);
    try
    {
        var file = Path.Combine(profRoot, "settings.json");
        // an old settings.json without profiles: its commands become the first profile, Starter not seeded yet
        File.WriteAllText(file, "{ \"language\": \"ar\", \"counters\": [ { \"id\": \"c1\", \"name\": \"Deaths\", \"count\": 4 } ], \"autoReplies\": [ { \"id\": \"r1\", \"triggers\": [\"!hi\"] } ] }");
        using (var migrated = new SettingsStore(file))
        {
            var state = migrated.GetProfilesState();
            AssertEqual(1, state.Profiles.Count, "migration makes one profile");
            AssertEqual("أوامري", state.Profiles[0].Name, "the first profile is named in the app language");
            AssertEqual(state.Profiles[0].Id, state.ActiveId, "the first profile is active");
            AssertEqual(1, state.Profiles[0].Counters, "existing commands are in the first profile");
            AssertEqual(1, migrated.Counters.Count, "live commands are untouched");
            AssertTrue(!state.StarterSeeded, "Starter is not seeded by migration");

            // Starter is added next to existing commands, not active
            var starter = new CommandProfile { Name = "البداية", Counters = new List<Counter> { new() { Id = "s1", Name = "Deaths" } } };
            AssertTrue(migrated.SeedStarter(starter, out var activated) && !activated, "Starter is added without taking over");
            AssertEqual(1, migrated.Counters.Count, "live commands are still the user's");
            AssertTrue(!migrated.SeedStarter(starter, out _), "Starter is seeded only once");
            var first = migrated.ActiveProfileId;
            var starterId = migrated.GetProfilesState().Profiles.Single(p => p.Name == "البداية").Id;

            // A -> B -> A keeps both sets, including edits made while live
            migrated.SaveCounter(new Counter { Id = "c2", Name = "Wins", Count = 2 });
            AssertTrue(migrated.SwitchProfile(starterId), "switch to Starter");
            AssertEqual("s1", migrated.Counters.Single().Id, "Starter's commands are live");
            migrated.SaveCounter(new Counter { Id = "s2", Name = "Extra" });
            AssertTrue(!migrated.SwitchProfile("nope"), "unknown profile is rejected");
            AssertTrue(migrated.SwitchProfile(first), "switch back");
            AssertEqual(2, migrated.Counters.Count, "the first set is back with the edit made earlier");
            AssertEqual(1, migrated.AutoReplies.Count, "replies are switched too");
        }
        using (var reopened = new SettingsStore(file))
        {
            var state = reopened.GetProfilesState();
            AssertEqual(2, state.Profiles.Count, "both profiles survive a restart");
            AssertTrue(state.StarterSeeded, "the Starter flag survives a restart");
            AssertEqual(2, reopened.Counters.Count, "the active set survives a restart");
            var other = state.Profiles.Single(p => p.Id != state.ActiveId);
            AssertEqual(2, other.Counters, "the inactive set survives a restart");

            // rename, duplicate, delete rules
            AssertTrue(reopened.RenameProfile(other.Id, "  Just   chatting "), "rename");
            AssertEqual("Just chatting", reopened.GetProfilesState().Profiles.Single(p => p.Id == other.Id).Name, "name is cleaned");
            AssertTrue(!reopened.RenameProfile(other.Id, "   "), "empty name is rejected");
            var copyId = reopened.DuplicateProfile(state.ActiveId, "Copy")!;
            AssertEqual(2, reopened.GetProfilesState().Profiles.Single(p => p.Id == copyId).Counters, "a duplicate holds the same commands");
            AssertTrue(reopened.DeleteProfile(copyId, out var changed) && !changed, "delete an inactive profile");
            AssertTrue(reopened.DeleteProfile(state.ActiveId, out changed) && changed, "delete the active profile switches");
            AssertEqual(other.Id, reopened.ActiveProfileId, "the remaining profile is live");
            AssertEqual(2, reopened.Counters.Count, "its commands are live");
            AssertTrue(!reopened.DeleteProfile(other.Id, out _), "the last profile cannot be deleted");
            AssertTrue(reopened.StarterSeeded, "deleting Starter or others never resets the flag");

            // reset: profiles cleared, Starter can be seeded again
            AssertTrue(reopened.ResetToDefaults(null, out var resetError) && resetError is null, "reset");
            var afterReset = reopened.GetProfilesState();
            AssertEqual(1, afterReset.Profiles.Count, "reset leaves one empty profile");
            AssertEqual(0, afterReset.Profiles[0].Counters, "reset empties it");
            AssertTrue(!afterReset.StarterSeeded, "reset allows Starter again");
        }
        using (var fresh = new SettingsStore(file))
        {
            AssertTrue(!fresh.StarterSeeded, "reset survives a restart");
            AssertTrue(fresh.SeedStarter(new CommandProfile { Name = "Starter", Counters = new List<Counter> { new() { Id = "s1", Name = "Deaths" } } }, out var activated) && activated, "a fresh start gets Starter live");
            var state = fresh.GetProfilesState();
            AssertEqual(1, state.Profiles.Count, "Starter replaces the empty placeholder");
            AssertEqual(1, fresh.Counters.Count, "Starter's commands are live");
        }
    }
    finally
    {
        try { Directory.Delete(profRoot, recursive: true); } catch { }
    }
}

var root = Path.Combine(Path.GetTempPath(), $"streamer-hub-task4-{Guid.NewGuid():N}");
Directory.CreateDirectory(root);
try
{
    using var settings = new SettingsStore(Path.Combine(root, "settings.json"));
    await using var server = new ChatOverlayServer(root, settings.ChatOverlay, preferredPort: 0);
    await server.StartAsync();
    var bridge = new ChatOverlayHostBridge(settings, server);

    var installedFonts = InstalledFontCatalog.GetFamilies();
    AssertTrue(installedFonts.Count > 0, "installed font catalogue is not empty");
    AssertEqual(
        installedFonts.Count,
        installedFonts.Distinct(StringComparer.OrdinalIgnoreCase).Count(),
        "installed font catalogue is unique");

    AssertEqual(settings.ChatOverlay, bridge.GetState(), "initial overlay state");
    AssertEqual(server.OverlayUrl.ToString(), bridge.GetUrl(), "overlay URL");

    using var socket = new ClientWebSocket();
    await socket.ConnectAsync(server.WebSocketUrl, CancellationToken.None);
    AssertEqual("app-version", Kind(await ReceiveAsync(socket)), "overlay pages are told the app version first");
    await ReceiveAsync(socket);
    await ReceiveAsync(socket);
    AssertEqual("disconnected", Kind(await ReceiveAsync(socket)), "safe initial disconnected state");
    AssertEqual("platforms", Kind(await ReceiveAsync(socket)), "platform state follows the connection state");

    // Settings are owned and validated by the UI; the host carries them
    // verbatim. What matters here is round-trip fidelity - an arbitrary nested
    // payload must survive save and broadcast with nothing dropped.
    const string settingsJson = """
    {
      "version": 2,
      "enabled": true,
      "block": { "x": 48, "y": 492, "width": 760, "height": 540, "anchor": "bottom-left" },
      "flow": { "maxMessages": 99, "durationSeconds": 0, "displayMode": "latest", "sizeScale": 250 },
      "text": { "wrapMode": "break-anywhere", "color": "#ff00ff" },
      "filters": { "blockedUsernames": ["spam*", "troll"], "hideBots": true },
      "futureFieldTheHostHasNeverHeardOf": { "nested": [1, 2, 3] }
    }
    """;
    var requested = JsonSerializer.Deserialize<ChatOverlaySettings>(settingsJson, Json.Options)!;

    AssertTrue(await bridge.SaveSettingsAsync(requested), "settings save result");

    var stored = bridge.GetState();
    AssertTrue(stored.Values.ContainsKey("version"), "version survives the round trip");
    AssertEqual(99, stored.Values["flow"].GetProperty("maxMessages").GetInt32(), "nested value is untouched");
    AssertEqual(0, stored.Values["flow"].GetProperty("durationSeconds").GetInt32(), "zero duration is not coerced away");
    AssertEqual("break-anywhere", stored.Values["text"].GetProperty("wrapMode").GetString(), "nested string survives");
    AssertEqual(2, stored.Values["filters"].GetProperty("blockedUsernames").GetArrayLength(), "arrays survive");
    AssertTrue(stored.Values.ContainsKey("futureFieldTheHostHasNeverHeardOf"), "unknown fields are not dropped");

    using (var settingsEvent = JsonDocument.Parse(await ReceiveAsync(socket)))
    {
        AssertEqual("settings", settingsEvent.RootElement.GetProperty("kind").GetString(), "settings event kind");
        var payload = settingsEvent.RootElement.GetProperty("payload");
        AssertEqual(99, payload.GetProperty("flow").GetProperty("maxMessages").GetInt32(), "broadcast carries nested settings");
        AssertEqual(250, payload.GetProperty("flow").GetProperty("sizeScale").GetInt32(), "broadcast carries sizeScale");
        AssertTrue(payload.TryGetProperty("futureFieldTheHostHasNeverHeardOf", out _), "broadcast keeps unknown fields");
    }

    await bridge.SetConnectedAsync(true);
    AssertEqual("connected", Kind(await ReceiveAsync(socket)), "connected transition");
    AssertEqual("platforms", Kind(await ReceiveAsync(socket)), "platforms after connecting");

    var message = new ChatMessage
    {
        Id = "task4-message",
        Username = "viewer",
        UserId = "100",
        AvatarUrl = "https://cdn.example/avatar.png",
        IsMod = true,
        Message = "hello overlay",
        Timestamp = "2026-08-27T12:00:00Z",
    };
    AssertTrue(await bridge.PublishChatMessageAsync(message), "chat publish result");
    using (var chatEvent = JsonDocument.Parse(await ReceiveAsync(socket)))
    {
        var payload = chatEvent.RootElement.GetProperty("payload");
        AssertEqual("chat-message", chatEvent.RootElement.GetProperty("kind").GetString(), "chat event kind");
        AssertEqual("task4-message", payload.GetProperty("id").GetString(), "chat message ID");
        AssertEqual("viewer", payload.GetProperty("username").GetString(), "chat username");
        AssertEqual("100", payload.GetProperty("userId").GetString(), "chat user ID");
        AssertEqual("https://cdn.example/avatar.png", payload.GetProperty("avatarUrl").GetString(), "chat avatar");
        AssertTrue(payload.GetProperty("isMod").GetBoolean(), "chat role");
        AssertEqual("hello overlay", payload.GetProperty("message").GetString(), "chat text");
    }

    // A profile resolved after its message was published must reach the overlay
    // so the first message from a viewer stops showing the fallback avatar.
    await bridge.PublishProfileAsync("100", "https://cdn.example/real-avatar.png", "#00ff00");
    using (var profileEvent = JsonDocument.Parse(await ReceiveAsync(socket)))
    {
        var payload = profileEvent.RootElement.GetProperty("payload");
        AssertEqual("profile", profileEvent.RootElement.GetProperty("kind").GetString(), "profile event kind");
        AssertEqual("100", payload.GetProperty("userId").GetString(), "profile user ID");
        AssertEqual("https://cdn.example/real-avatar.png", payload.GetProperty("avatarUrl").GetString(), "profile avatar");
        AssertEqual("#00ff00", payload.GetProperty("color").GetString(), "profile colour");
    }

    await bridge.PublishClearAsync(new ChatClear(ChatClearScope.Message, "task4-message"));
    using (var clearEvent = JsonDocument.Parse(await ReceiveAsync(socket)))
    {
        var payload = clearEvent.RootElement.GetProperty("payload");
        AssertEqual("clear", clearEvent.RootElement.GetProperty("kind").GetString(), "clear event kind");
        AssertEqual("message", payload.GetProperty("scope").GetString(), "clear scope");
        AssertEqual("task4-message", payload.GetProperty("id").GetString(), "clear target");
    }

    await bridge.PublishClearAsync(new ChatClear(ChatClearScope.All, null));
    using (var clearEvent = JsonDocument.Parse(await ReceiveAsync(socket)))
    {
        AssertEqual("all", clearEvent.RootElement.GetProperty("payload").GetProperty("scope").GetString(), "full clear scope");
    }

    var emotes = new Dictionary<string, IReadOnlyDictionary<string, string>>
    {
        ["bttv"] = new Dictionary<string, string> { ["catJAM"] = "https://cdn.betterttv.net/emote/x/3x" },
    };
    await bridge.PublishEmotesAsync(emotes);
    using (var emoteEvent = JsonDocument.Parse(await ReceiveAsync(socket)))
    {
        var payload = emoteEvent.RootElement.GetProperty("payload");
        AssertEqual("emotes", emoteEvent.RootElement.GetProperty("kind").GetString(), "emote event kind");
        AssertEqual(
            "https://cdn.betterttv.net/emote/x/3x",
            payload.GetProperty("providers").GetProperty("bttv").GetProperty("catJAM").GetString(),
            "emote map contents");
    }

    // Share files: export, parse, merge
    {
        var theirCounter = new Counter { Id = "11111111-aaaa-bbbb-cccc-000000000001", Name = "Deaths", Count = 99 };
        var theirReply = new AutoReply { Id = "22222222-aaaa-bbbb-cccc-000000000002", Trigger = "hi", Triggers = new() { "hi" }, Response = "counter 11111111-aaaa-bbbb-cccc-000000000001", Enabled = true };
        var theirSeq = new CommandSequence { Id = "33333333-aaaa-bbbb-cccc-000000000003", Name = "Shoutout", Enabled = true };
        var theirOverlay = new ChatOverlayInstance { Id = "default", Name = "Main Overlay", IsMain = true, Settings = new ChatOverlaySettings { Values = new() { ["fontSize"] = JsonDocument.Parse("22").RootElement.Clone() } } };
        var built = ShareBundles.Build(new[] { theirCounter }, new[] { theirReply }, new[] { theirSeq }, new[] { theirOverlay }, includeCommands: true, includeOverlays: true, "0.4.25");
        AssertEqual(0, built.Counters[0].Count, "a shared counter starts from zero");
        var text = ShareBundles.Serialize(built);
        AssertTrue(!text.Contains("accessToken", StringComparison.OrdinalIgnoreCase), "no login data in a share file");
        AssertTrue(ShareBundles.TryParse(text, out var parsed, out var parseError), "a share file reads back");
        AssertEqual(1, parsed.Sequences.Count, "sequence survives the round trip");
        AssertTrue(!ShareBundles.TryParse("{\"counters\":[]}", out _, out var notShare) && notShare == "NOT A SHARE FILE", "a settings file is not a share file");
        AssertTrue(!ShareBundles.TryParse(text.Replace("\"version\": 1", "\"version\": 9"), out _, out var tooNew) && tooNew == "NEWER VERSION", "a newer share file is refused");
        AssertTrue(!ShareBundles.TryParse("not json", out _, out _), "garbage is refused");
        AssertEqual(0, ShareBundles.Build(new[] { theirCounter }, new[] { theirReply }, new[] { theirSeq }, new[] { theirOverlay }, true, false, "x").ChatOverlays.Count, "overlays can be left out");

        var mine = new Counter { Id = "mine", Name = "Mine", Count = 5, Commands = new CounterConfig { Increase = new CounterCommandConfig { CommandName = "deaths" } } };
        var mineSeq = new CommandSequence { Id = "my-seq", Name = "Mine", Enabled = true };
        var mainOverlay = new ChatOverlayInstance { Id = "default", Name = "Main Overlay", IsMain = true };
        var merged = ShareBundles.Merge(new[] { mine }, Array.Empty<AutoReply>(), new[] { mineSeq }, new[] { mainOverlay }, parsed);
        AssertEqual(2, merged.Counters.Count, "imported counter is added");
        AssertEqual(5, merged.Counters[0].Count, "my counter keeps its count");
        AssertEqual("mine", merged.Counters[0].Id, "my counter keeps its id");
        AssertTrue(merged.Counters[1].Id != theirCounter.Id, "imported counter gets a fresh id");
        AssertEqual(0, merged.Counters[1].Count, "imported counter starts at zero");
        AssertTrue(merged.Clashes.Any(c => c.Contains("deaths")), "a command that is already used is reported");
        AssertEqual(2, merged.Sequences.Count, "imported sequence is added");
        AssertTrue(merged.Sequences[0].Enabled && !merged.Sequences[1].Enabled, "imported sequences arrive switched off, mine untouched");
        AssertTrue(!merged.AutoReplies[0].Enabled, "imported replies arrive switched off");
        AssertTrue(merged.AutoReplies[0].Response.Contains(merged.Counters[1].Id), "references to an imported counter follow its new id");
        AssertEqual(2, merged.ChatOverlays.Count, "imported overlay is added next to the main one");
        AssertTrue(merged.ChatOverlays[0].IsMain && !merged.ChatOverlays[1].IsMain, "the main overlay stays the main one");
        AssertEqual("Main Overlay (shared)", merged.ChatOverlays[1].Name, "imported overlay is named apart");

        var again = ShareBundles.Merge(merged.Counters, merged.AutoReplies, merged.Sequences, merged.ChatOverlays, parsed);
        AssertEqual(0, again.Added.Counters + again.Added.Replies + again.Added.Sequences + again.Added.Overlays, "importing the same file twice adds nothing");
        AssertEqual(4, again.Skipped, "the repeat is reported as already there");
    }

    await bridge.SetConnectedAsync(false);
    AssertEqual("disconnected", Kind(await ReceiveAsync(socket)), "disconnected transition");
    AssertEqual("platforms", Kind(await ReceiveAsync(socket)), "platforms after disconnecting");
    Console.WriteLine("All Task 4 native host bridge tests passed.");
}
finally
{
    try { Directory.Delete(root, recursive: true); } catch { }
}

static async Task<string> ReceiveAsync(ClientWebSocket socket)
{
    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3));
    var buffer = new byte[16 * 1024];
    using var stream = new MemoryStream();
    WebSocketReceiveResult result;
    do
    {
        result = await socket.ReceiveAsync(buffer, timeout.Token);
        if (result.MessageType == WebSocketMessageType.Close)
            throw new InvalidOperationException("websocket closed before receiving a message");
        stream.Write(buffer, 0, result.Count);
    } while (!result.EndOfMessage);
    return Encoding.UTF8.GetString(stream.ToArray());
}

static string Kind(string json)
{
    using var document = JsonDocument.Parse(json);
    return document.RootElement.GetProperty("kind").GetString() ?? string.Empty;
}

static void AssertTrue(bool value, string label)
{
    if (!value) throw new InvalidOperationException($"{label}: expected true");
}

static void AssertEqual<T>(T expected, T actual, string label)
{
    if (!EqualityComparer<T>.Default.Equals(expected, actual))
        throw new InvalidOperationException($"{label}: expected {expected}, got {actual}");
}