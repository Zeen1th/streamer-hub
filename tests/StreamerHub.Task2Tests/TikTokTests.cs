using System.IO.Compression;
using System.Text;
using StreamerHub.Core.TikTok;

/// <summary>TikTok LIVE: protobuf decoding, the chat line mapping, and the small parsers of the connection client.</summary>
static class TikTokTests
{
    public static Task DecodesChatMessage()
    {
        var payload = new Pb()
            .Msg(1, Common(7_000_000_001, 1_765_000_000_123))
            .Msg(2, User(42, "noura.plays", "نورة", "https://p16.example/avatar.webp"))
            .Str(3, "السلام عليكم")
            .Msg(18, new Pb().Bool(5, true))
            .Build();
        var ev = TikTokWebcast.Decode(new TikTokWebcast.RawMessage("WebcastChatMessage", payload))
            ?? throw new InvalidOperationException("chat did not decode");
        Expect(ev.Kind == TikTokEventKind.Chat, "kind");
        Expect(ev.MessageId == "7000000001", "message id " + ev.MessageId);
        Expect(ev.CreateTimeMs == 1_765_000_000_123, "create time");
        Expect(ev.Text == "السلام عليكم", "text");
        Expect(ev.User.UniqueId == "noura.plays" && ev.User.Nickname == "نورة", "user names");
        Expect(ev.User.AvatarUrl == "https://p16.example/avatar.webp", "avatar");
        Expect(ev.User.Identity.IsModerator && !ev.User.Identity.IsAnchor, "moderator flag");
        return Task.CompletedTask;
    }

    public static Task DecodesGiftAndStreak()
    {
        byte[] Gift(int type, int repeatEnd) => new Pb()
            .Msg(1, Common(9, 1_765_000_000_000))
            .Int(2, 5655)
            .Int(5, 5)
            .Msg(7, User(1, "khaled_99", "Khaled", null))
            .Int(9, repeatEnd)
            .Msg(15, new Pb().Msg(1, new Pb().Str(1, "https://p16.example/rose.png")).Int(11, type).Int(12, 1).Str(16, "Rose"))
            .Build();

        var running = TikTokWebcast.Decode(new("WebcastGiftMessage", Gift(1, 0)))!;
        Expect(running.StreakRunning, "combo gift without repeatEnd is a running streak");
        var done = TikTokWebcast.Decode(new("WebcastGiftMessage", Gift(1, 1)))!;
        Expect(!done.StreakRunning && done.Count == 5 && done.GiftName == "Rose" && done.Diamonds == 1, "finished streak");
        Expect(done.GiftImageUrl == "https://p16.example/rose.png", "gift picture");
        var single = TikTokWebcast.Decode(new("WebcastGiftMessage", Gift(2, 0)))!;
        Expect(!single.StreakRunning, "non-combo gift is shown at once");

        var mapper = new TikTokChatMapper();
        var now = DateTimeOffset.FromUnixTimeMilliseconds(1_765_000_000_500);
        Expect(mapper.Map(running, now) is null, "running streak is not shown");
        var line = mapper.Map(done, now) ?? throw new InvalidOperationException("finished gift not shown");
        Expect(line.EventKind == "gift" && line.EventCount == 5 && line.EventLabel == "Rose", "gift line fields");
        Expect(line.Message == "sent Rose x5", "gift fallback text " + line.Message);
        return Task.CompletedTask;
    }

    public static Task DecodesFollowLikeJoinAndEnd()
    {
        var follow = TikTokWebcast.Decode(new("WebcastSocialMessage", new Pb()
            .Msg(1, Common(1, 0, "pm_mt_msg_viewer_follow"))
            .Msg(2, User(5, "mia.moon", "Mia", null))
            .Build()));
        Expect(follow?.Kind == TikTokEventKind.Follow, "follow");
        var share = TikTokWebcast.Decode(new("WebcastSocialMessage", new Pb()
            .Msg(1, Common(2, 0, "pm_mt_msg_viewer_share"))
            .Msg(2, User(5, "mia.moon", "Mia", null))
            .Build()));
        Expect(share is null, "a share is not a follow");

        var like = TikTokWebcast.Decode(new("WebcastLikeMessage", new Pb().Msg(1, Common(3, 0)).Int(2, 15).Msg(5, User(6, "sara", "Sara", null)).Build()));
        Expect(like?.Kind == TikTokEventKind.Like && like.Count == 15, "like count");

        var join = TikTokWebcast.Decode(new("WebcastMemberMessage", new Pb().Msg(1, Common(4, 0)).Msg(2, User(7, "omar", "Omar", null)).Int(10, 1).Build()));
        Expect(join?.Kind == TikTokEventKind.Join, "join");

        var end = TikTokWebcast.Decode(new("WebcastControlMessage", new Pb().Msg(1, Common(5, 0)).Int(2, 3).Build()));
        Expect(end?.Kind == TikTokEventKind.StreamEnded, "stream ended");
        Expect(new TikTokChatMapper().Map(end!, DateTimeOffset.UtcNow) is null, "stream end is not a chat line");

        Expect(TikTokWebcast.Decode(new("WebcastRoomUserSeqMessage", new byte[] { 8, 1 })) is null, "unknown method ignored");
        Expect(TikTokWebcast.Decode(new("WebcastChatMessage", new byte[] { 0x0a, 0x05, 0x01 })) is null, "truncated payload ignored");
        return Task.CompletedTask;
    }

    public static Task ReadsPushFrameAndGzippedFetchResult()
    {
        var chat = new Pb().Msg(1, Common(11, 0)).Msg(2, User(1, "a", "A", null)).Str(3, "hi").Build();
        var result = new Pb()
            .Msg(1, new Pb().Str(1, "WebcastChatMessage").Bytes(2, chat))
            .Str(2, "cursor-1")
            .Str(5, "ext-1")
            .Msg(7, new Pb().Str(1, "imprp").Str(2, "abc"))
            .Bool(9, true)
            .Str(10, "wss://webcast.example/ws")
            .Build();
        using var gz = new MemoryStream();
        using (var zip = new GZipStream(gz, CompressionLevel.Fastest, leaveOpen: true)) zip.Write(result);
        var frame = new Pb().Int(1, 1).Int(2, 77).Str(6, "gzip").Str(7, "msg").Bytes(8, gz.ToArray()).Build();

        var push = TikTokWebcast.ReadPushFrame(frame);
        Expect(push.LogId == 77 && push.PayloadType == "msg" && push.PayloadEncoding == "gzip", "push frame header");
        var fetch = TikTokWebcast.ReadFetchResult(TikTokWebcast.Gunzip(push.Payload));
        Expect(fetch.Cursor == "cursor-1" && fetch.InternalExt == "ext-1" && fetch.NeedAck, "fetch fields");
        Expect(fetch.PushServer == "wss://webcast.example/ws", "push server");
        Expect(fetch.RouteParams.TryGetValue("imprp", out var v) && v == "abc", "route params");
        Expect(fetch.Messages.Count == 1 && fetch.Messages[0].Method == "WebcastChatMessage", "messages");
        Expect(TikTokWebcast.Decode(fetch.Messages[0])?.Text == "hi", "inner chat");
        // Plain (not gzipped) payloads pass through untouched
        Expect(TikTokWebcast.Gunzip(result).SequenceEqual(result), "plain payload passthrough");

        var uri = TikTokLiveClient.BuildSocketUri(fetch, "123");
        var q = uri.Query;
        Expect(uri.Host == "webcast.example" && q.Contains("room_id=123") && q.Contains("cursor=cursor-1") && q.Contains("imprp=abc"), "socket uri " + uri);
        return Task.CompletedTask;
    }

    public static Task MapsChatLineForTheOverlay()
    {
        var now = DateTimeOffset.FromUnixTimeMilliseconds(1_765_000_100_000);
        var user = new TikTokUser("42", "noura.plays", "نورة", null) { Identity = new TikTokIdentity(true, false, false, true) };
        var line = TikTokChatMapper.ToChatMessage(new TikTokLiveEvent(TikTokEventKind.Chat, "55", 1_765_000_099_000, user) { Text = "hello" }, now);
        Expect(line.Platform == "tiktok" && line.Id == "tt-55", "platform and id");
        Expect(line.UserId == "tiktok:42", "user id is prefixed so it never matches a Twitch id");
        Expect(line.Username == "نورة" && line.UserLogin == "noura.plays", "names");
        Expect(line.IsMod && !line.IsBroadcaster, "flags");
        Expect(line.EventKind is null && line.Message == "hello", "chat text");
        Expect(line.SentAtMs == 1_765_000_099_000, "send time");

        // Seconds are converted, wild clocks fall back to now
        Expect(TikTokChatMapper.ToTime(1_765_000_099, now).ToUnixTimeMilliseconds() == 1_765_000_099_000, "seconds to ms");
        Expect(TikTokChatMapper.ToTime(0, now) == now, "missing time");
        Expect(TikTokChatMapper.ToTime(now.AddDays(3).ToUnixTimeMilliseconds(), now) == now, "far future time");

        // Likes: one line per viewer per 30 s
        var mapper = new TikTokChatMapper();
        var like = new TikTokLiveEvent(TikTokEventKind.Like, "1", 0, user) { Count = 3 };
        Expect(mapper.Map(like, now) is not null, "first like shown");
        Expect(mapper.Map(like with { MessageId = "2" }, now.AddSeconds(10)) is null, "like within 30 s dropped");
        Expect(mapper.Map(like with { MessageId = "3" }, now.AddSeconds(31)) is not null, "like after 30 s shown");
        return Task.CompletedTask;
    }

    public static Task ParsesUsernameRoomAndCookies()
    {
        Expect(TikTokLiveClient.NormalizeUsername("  @Noura.Plays ") == "noura.plays", "at sign and case");
        Expect(TikTokLiveClient.NormalizeUsername("https://www.tiktok.com/@cnn/live?lang=en") == "cnn", "profile link");
        Expect(TikTokLiveClient.NormalizeUsername("bad name!") == "bad", "stops at a space");
        Expect(TikTokLiveClient.NormalizeUsername(null) == string.Empty, "empty");

        var live = TikTokLiveClient.ParseRoomInfo("{\"statusCode\":0,\"data\":{\"user\":{\"roomId\":\"7720\",\"status\":2},\"liveRoom\":{\"status\":2}}}");
        Expect(live.IsLive && live.RoomId == "7720", "live room");
        var offline = TikTokLiveClient.ParseRoomInfo("{\"statusCode\":0,\"data\":{\"user\":{\"roomId\":\"7720\",\"status\":4},\"liveRoom\":{\"status\":4}}}");
        Expect(!offline.IsLive, "offline room");
        try
        {
            TikTokLiveClient.ParseRoomInfo("{\"statusCode\":19881007,\"data\":{}}");
            throw new InvalidOperationException("expected user-not-found");
        }
        catch (TikTokConnectException ex) when (ex.Code == "user-not-found") { }

        var pairs = TikTokLiveClient.ParseCookiePairs("ttwid=1%7Cabc; Path=/; Domain=tiktok.com; Expires=Thu, 18-Dec-2027 10:00:00 GMT; HttpOnly");
        Expect(pairs.Count == 1 && pairs[0].Key == "ttwid" && pairs[0].Value == "1%7Cabc", "cookie pairs: " + string.Join(",", pairs));
        return Task.CompletedTask;
    }

    private static Pb Common(long msgId, long createTime, string? displayKey = null)
    {
        var pb = new Pb().Int(2, msgId).Int(4, createTime);
        if (displayKey is not null) pb.Msg(8, new Pb().Str(1, displayKey));
        return pb;
    }

    private static Pb User(long id, string uniqueId, string nickname, string? avatar)
    {
        var pb = new Pb().Int(1, id).Str(3, nickname).Str(38, uniqueId);
        if (avatar is not null) pb.Msg(9, new Pb().Str(1, avatar));
        return pb;
    }

    private static void Expect(bool condition, string what)
    {
        if (!condition) throw new InvalidOperationException("expected: " + what);
    }

    /// <summary>A tiny protobuf writer for test payloads (the app's own writer is internal).</summary>
    private sealed class Pb
    {
        private readonly MemoryStream _s = new();

        public Pb Int(int field, long value) { Key(field, 0); Varint((ulong)value); return this; }
        public Pb Bool(int field, bool value) => Int(field, value ? 1 : 0);
        public Pb Str(int field, string value) => Bytes(field, Encoding.UTF8.GetBytes(value));
        public Pb Msg(int field, Pb inner) => Bytes(field, inner.Build());
        public Pb Bytes(int field, byte[] value) { Key(field, 2); Varint((ulong)value.Length); _s.Write(value); return this; }
        public byte[] Build() => _s.ToArray();

        private void Key(int field, int wire) => Varint((ulong)((field << 3) | wire));
        private void Varint(ulong v)
        {
            while (v >= 0x80) { _s.WriteByte((byte)(v | 0x80)); v >>= 7; }
            _s.WriteByte((byte)v);
        }
    }
}
