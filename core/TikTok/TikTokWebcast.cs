using System.IO.Compression;

namespace StreamerHub.Core.TikTok;

/// <summary>
/// Reads TikTok LIVE's "webcast" protobuf messages (the same format the TikTok website uses) and builds
/// the frames a viewer sends. Field numbers come from the community schema used by TikTok-Live-Connector
/// (tiktok-live-proto v3). Only the fields the app shows are read.
/// </summary>
public static class TikTokWebcast
{
    public sealed record PushFrame(long LogId, string PayloadEncoding, string PayloadType, byte[] Payload);

    public sealed record RawMessage(string Method, byte[] Payload);

    public sealed record FetchResult(
        IReadOnlyList<RawMessage> Messages,
        string Cursor,
        string InternalExt,
        IReadOnlyDictionary<string, string> RouteParams,
        bool NeedAck,
        string PushServer);

    public static PushFrame ReadPushFrame(ReadOnlySpan<byte> data)
    {
        long logId = 0;
        string encoding = string.Empty, type = string.Empty;
        byte[] payload = Array.Empty<byte>();
        var r = new ProtoReader(data);
        while (r.Next(out var field, out var wire))
        {
            switch (field)
            {
                case 2 when wire == 0: logId = r.ReadInt64(); break;
                case 6 when wire == 2: encoding = r.ReadString(); break;
                case 7 when wire == 2: type = r.ReadString(); break;
                case 8 when wire == 2: payload = r.ReadBytes().ToArray(); break;
                default: r.Skip(wire); break;
            }
        }
        return new PushFrame(logId, encoding, type, payload);
    }

    /// <summary>Unpacks a payload when it is gzip (TikTok compresses pushed batches when asked to).</summary>
    public static byte[] Gunzip(byte[] payload)
    {
        if (payload.Length < 3 || payload[0] != 0x1f || payload[1] != 0x8b || payload[2] != 0x08) return payload;
        using var input = new MemoryStream(payload);
        using var gzip = new GZipStream(input, CompressionMode.Decompress);
        using var output = new MemoryStream();
        gzip.CopyTo(output);
        return output.ToArray();
    }

    public static FetchResult ReadFetchResult(ReadOnlySpan<byte> data)
    {
        var messages = new List<RawMessage>();
        var routeParams = new Dictionary<string, string>(StringComparer.Ordinal);
        string cursor = string.Empty, internalExt = string.Empty, pushServer = string.Empty;
        var needAck = false;
        var r = new ProtoReader(data);
        while (r.Next(out var field, out var wire))
        {
            switch (field)
            {
                case 1 when wire == 2: messages.Add(ReadRawMessage(r.ReadBytes())); break;
                case 2 when wire == 2: cursor = r.ReadString(); break;
                case 5 when wire == 2: internalExt = r.ReadString(); break;
                case 7 when wire == 2:
                {
                    var (key, value) = ReadStringPair(r.ReadBytes());
                    if (key.Length > 0) routeParams[key] = value;
                    break;
                }
                case 9 when wire == 0: needAck = r.ReadBool(); break;
                case 10 when wire == 2: pushServer = r.ReadString(); break;
                default: r.Skip(wire); break;
            }
        }
        return new FetchResult(messages, cursor, internalExt, routeParams, needAck, pushServer);
    }

    private static RawMessage ReadRawMessage(ReadOnlySpan<byte> data)
    {
        var method = string.Empty;
        byte[] payload = Array.Empty<byte>();
        var r = new ProtoReader(data);
        while (r.Next(out var field, out var wire))
        {
            switch (field)
            {
                case 1 when wire == 2: method = r.ReadString(); break;
                case 2 when wire == 2: payload = r.ReadBytes().ToArray(); break;
                default: r.Skip(wire); break;
            }
        }
        return new RawMessage(method, payload);
    }

    private static (string Key, string Value) ReadStringPair(ReadOnlySpan<byte> data)
    {
        string key = string.Empty, value = string.Empty;
        var r = new ProtoReader(data);
        while (r.Next(out var field, out var wire))
        {
            if (field == 1 && wire == 2) key = r.ReadString();
            else if (field == 2 && wire == 2) value = r.ReadString();
            else r.Skip(wire);
        }
        return (key, value);
    }

    /// <summary>Turns one pushed message into an app event, or null for kinds the app does not show.</summary>
    public static TikTokLiveEvent? Decode(RawMessage message)
    {
        try
        {
            return message.Method switch
            {
                "WebcastChatMessage" => DecodeChat(message.Payload),
                "WebcastGiftMessage" => DecodeGift(message.Payload),
                "WebcastSocialMessage" => DecodeSocial(message.Payload),
                "WebcastLikeMessage" => DecodeLike(message.Payload),
                "WebcastMemberMessage" => DecodeMember(message.Payload),
                "WebcastControlMessage" => DecodeControl(message.Payload),
                _ => null,
            };
        }
        catch (FormatException)
        {
            return null;
        }
    }

    private sealed class Common
    {
        public string MsgId = string.Empty;
        public long CreateTime;
        public string DisplayKey = string.Empty;
    }

    private static Common ReadCommon(ReadOnlySpan<byte> data)
    {
        var common = new Common();
        var r = new ProtoReader(data);
        while (r.Next(out var field, out var wire))
        {
            switch (field)
            {
                case 2 when wire == 0: common.MsgId = r.ReadVarint().ToString(System.Globalization.CultureInfo.InvariantCulture); break;
                case 4 when wire == 0: common.CreateTime = r.ReadInt64(); break;
                case 8 when wire == 2: common.DisplayKey = ReadTextKey(r.ReadBytes()); break;
                default: r.Skip(wire); break;
            }
        }
        return common;
    }

    private static string ReadTextKey(ReadOnlySpan<byte> data)
    {
        var r = new ProtoReader(data);
        while (r.Next(out var field, out var wire))
        {
            if (field == 1 && wire == 2) return r.ReadString();
            r.Skip(wire);
        }
        return string.Empty;
    }

    private static TikTokUser ReadUser(ReadOnlySpan<byte> data)
    {
        string id = string.Empty, uniqueId = string.Empty, nickname = string.Empty;
        string? avatar = null;
        var r = new ProtoReader(data);
        while (r.Next(out var field, out var wire))
        {
            switch (field)
            {
                case 1 when wire == 0: id = r.ReadVarint().ToString(System.Globalization.CultureInfo.InvariantCulture); break;
                case 3 when wire == 2: nickname = r.ReadString(); break;
                case 9 when wire == 2: avatar ??= ReadFirstImageUrl(r.ReadBytes()); break;
                case 38 when wire == 2: uniqueId = r.ReadString(); break;
                default: r.Skip(wire); break;
            }
        }
        return new TikTokUser(id, uniqueId, nickname, avatar);
    }

    private static string? ReadFirstImageUrl(ReadOnlySpan<byte> data)
    {
        var r = new ProtoReader(data);
        while (r.Next(out var field, out var wire))
        {
            if (field == 1 && wire == 2)
            {
                var url = r.ReadString();
                if (url.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return url;
                continue;
            }
            r.Skip(wire);
        }
        return null;
    }

    private static TikTokIdentity ReadIdentity(ReadOnlySpan<byte> data)
    {
        bool subscriber = false, follower = false, moderator = false, anchor = false;
        var r = new ProtoReader(data);
        while (r.Next(out var field, out var wire))
        {
            if (wire != 0) { r.Skip(wire); continue; }
            var value = r.ReadBool();
            switch (field)
            {
                case 2: subscriber = value; break;
                case 4: follower = value; break;
                case 5: moderator = value; break;
                case 6: anchor = value; break;
            }
        }
        return new TikTokIdentity(moderator, anchor, subscriber, follower);
    }

    private static TikTokLiveEvent? DecodeChat(byte[] payload)
    {
        Common? common = null;
        TikTokUser? user = null;
        var text = string.Empty;
        var identity = TikTokIdentity.None;
        var r = new ProtoReader(payload);
        while (r.Next(out var field, out var wire))
        {
            switch (field)
            {
                case 1 when wire == 2: common = ReadCommon(r.ReadBytes()); break;
                case 2 when wire == 2: user = ReadUser(r.ReadBytes()); break;
                case 3 when wire == 2: text = r.ReadString(); break;
                case 18 when wire == 2: identity = ReadIdentity(r.ReadBytes()); break;
                default: r.Skip(wire); break;
            }
        }
        if (user is null || string.IsNullOrWhiteSpace(text)) return null;
        return new TikTokLiveEvent(TikTokEventKind.Chat, common?.MsgId ?? string.Empty, common?.CreateTime ?? 0, user with { Identity = identity })
        {
            Text = text,
        };
    }

    private static TikTokLiveEvent? DecodeGift(byte[] payload)
    {
        Common? common = null;
        TikTokUser? user = null;
        var identity = TikTokIdentity.None;
        int repeatCount = 0, repeatEnd = 0;
        long giftId = 0;
        string giftName = string.Empty;
        string? giftImage = null;
        int giftType = 0, diamonds = 0;
        var r = new ProtoReader(payload);
        while (r.Next(out var field, out var wire))
        {
            switch (field)
            {
                case 1 when wire == 2: common = ReadCommon(r.ReadBytes()); break;
                case 2 when wire == 0: giftId = r.ReadInt64(); break;
                case 5 when wire == 0: repeatCount = (int)r.ReadVarint(); break;
                case 7 when wire == 2: user = ReadUser(r.ReadBytes()); break;
                case 9 when wire == 0: repeatEnd = (int)r.ReadVarint(); break;
                case 15 when wire == 2:
                {
                    var g = new ProtoReader(r.ReadBytes());
                    while (g.Next(out var gf, out var gw))
                    {
                        switch (gf)
                        {
                            case 1 when gw == 2: giftImage ??= ReadFirstImageUrl(g.ReadBytes()); break;
                            case 11 when gw == 0: giftType = (int)g.ReadVarint(); break;
                            case 12 when gw == 0: diamonds = (int)g.ReadVarint(); break;
                            case 16 when gw == 2: giftName = g.ReadString(); break;
                            case 21 when gw == 2: giftImage ??= ReadFirstImageUrl(g.ReadBytes()); break;
                            default: g.Skip(gw); break;
                        }
                    }
                    break;
                }
                case 32 when wire == 2: identity = ReadIdentity(r.ReadBytes()); break;
                default: r.Skip(wire); break;
            }
        }
        if (user is null) return null;
        // Combo gifts (type 1) arrive once per tap while the streak runs; only the last one (repeatEnd) carries the total.
        var streakRunning = giftType == 1 && repeatEnd == 0;
        return new TikTokLiveEvent(TikTokEventKind.Gift, common?.MsgId ?? string.Empty, common?.CreateTime ?? 0, user with { Identity = identity })
        {
            Count = Math.Max(1, repeatCount),
            GiftId = giftId,
            GiftName = giftName,
            GiftImageUrl = giftImage,
            Diamonds = diamonds,
            StreakRunning = streakRunning,
        };
    }

    private static TikTokLiveEvent? DecodeSocial(byte[] payload)
    {
        Common? common = null;
        TikTokUser? user = null;
        long action = 0;
        var r = new ProtoReader(payload);
        while (r.Next(out var field, out var wire))
        {
            switch (field)
            {
                case 1 when wire == 2: common = ReadCommon(r.ReadBytes()); break;
                case 2 when wire == 2: user = ReadUser(r.ReadBytes()); break;
                case 4 when wire == 0: action = r.ReadInt64(); break;
                default: r.Skip(wire); break;
            }
        }
        if (user is null) return null;
        var key = common?.DisplayKey ?? string.Empty;
        var isFollow = key.Contains("follow", StringComparison.OrdinalIgnoreCase) || (key.Length == 0 && action == 1);
        if (!isFollow) return null;
        return new TikTokLiveEvent(TikTokEventKind.Follow, common?.MsgId ?? string.Empty, common?.CreateTime ?? 0, user);
    }

    private static TikTokLiveEvent? DecodeLike(byte[] payload)
    {
        Common? common = null;
        TikTokUser? user = null;
        var count = 0;
        var r = new ProtoReader(payload);
        while (r.Next(out var field, out var wire))
        {
            switch (field)
            {
                case 1 when wire == 2: common = ReadCommon(r.ReadBytes()); break;
                case 2 when wire == 0: count = (int)r.ReadVarint(); break;
                case 5 when wire == 2: user = ReadUser(r.ReadBytes()); break;
                default: r.Skip(wire); break;
            }
        }
        if (user is null) return null;
        return new TikTokLiveEvent(TikTokEventKind.Like, common?.MsgId ?? string.Empty, common?.CreateTime ?? 0, user) { Count = Math.Max(1, count) };
    }

    private static TikTokLiveEvent? DecodeMember(byte[] payload)
    {
        Common? common = null;
        TikTokUser? user = null;
        var action = 0;
        var r = new ProtoReader(payload);
        while (r.Next(out var field, out var wire))
        {
            switch (field)
            {
                case 1 when wire == 2: common = ReadCommon(r.ReadBytes()); break;
                case 2 when wire == 2: user = ReadUser(r.ReadBytes()); break;
                case 10 when wire == 0: action = (int)r.ReadVarint(); break;
                default: r.Skip(wire); break;
            }
        }
        // action 1 = joined the LIVE; other values are admin changes and the like
        if (user is null || action != 1) return null;
        return new TikTokLiveEvent(TikTokEventKind.Join, common?.MsgId ?? string.Empty, common?.CreateTime ?? 0, user);
    }

    private static TikTokLiveEvent? DecodeControl(byte[] payload)
    {
        var action = 0;
        var r = new ProtoReader(payload);
        while (r.Next(out var field, out var wire))
        {
            if (field == 2 && wire == 0) action = (int)r.ReadVarint();
            else r.Skip(wire);
        }
        // 3 = stream ended, 4 = stream suspended by TikTok
        return action is 3 or 4
            ? new TikTokLiveEvent(TikTokEventKind.StreamEnded, string.Empty, 0, new TikTokUser(string.Empty, string.Empty, string.Empty, null))
            : null;
    }

    /// <summary>The first frame after connecting: enter the room as an anonymous viewer.</summary>
    public static byte[] BuildEnterRoomFrame(string roomId, long enterUniqueId)
    {
        var enter = new ProtoWriter()
            .Int64(1, long.Parse(roomId, System.Globalization.CultureInfo.InvariantCulture))
            .Int64(4, 12)
            .String(5, "audience")
            .Int64(8, enterUniqueId)
            .String(9, "0")
            .ToArray();
        return BuildFrame("im_enter_room", enter, 0);
    }

    public static byte[] BuildHeartbeatFrame(string roomId, long seq)
    {
        var hb = new ProtoWriter()
            .Int64(1, long.Parse(roomId, System.Globalization.CultureInfo.InvariantCulture))
            .Int64(2, seq)
            .ToArray();
        return BuildFrame("hb", hb, 0);
    }

    public static byte[] BuildAckFrame(long logId, string internalExt) =>
        BuildFrame("ack", System.Text.Encoding.UTF8.GetBytes(internalExt), logId);

    private static byte[] BuildFrame(string payloadType, byte[] payload, long logId) =>
        new ProtoWriter()
            .Int64(2, logId)
            .String(6, "pb")
            .String(7, payloadType)
            .Bytes(8, payload)
            .ToArray();
}

public enum TikTokEventKind
{
    Chat,
    Gift,
    Follow,
    Like,
    Join,
    StreamEnded,
}

public sealed record TikTokIdentity(bool IsModerator, bool IsAnchor, bool IsSubscriber, bool IsFollower)
{
    public static readonly TikTokIdentity None = new(false, false, false, false);
}

public sealed record TikTokUser(string Id, string UniqueId, string Nickname, string? AvatarUrl)
{
    public TikTokIdentity Identity { get; init; } = TikTokIdentity.None;
}

public sealed record TikTokLiveEvent(TikTokEventKind Kind, string MessageId, long CreateTimeMs, TikTokUser User)
{
    public string Text { get; init; } = string.Empty;
    public int Count { get; init; } = 1;
    public long GiftId { get; init; }
    public string GiftName { get; init; } = string.Empty;
    public string? GiftImageUrl { get; init; }
    public int Diamonds { get; init; }
    /// <summary>A combo gift whose streak is still going; the final message of the streak carries the total.</summary>
    public bool StreakRunning { get; init; }
}
