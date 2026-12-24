using System.Collections.Concurrent;
using System.Diagnostics.CodeAnalysis;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using StreamerHub.Core.Rpc;

namespace StreamerHub.Core.Twitch;

public enum TwitchState
{
    Disconnected,
    Connecting,
    Connected,
    Reconnecting,
    AuthFailed,
    Stopped,
}

public sealed class TwitchIrcClient : ITwitchClient
{
    private static readonly HttpClient Helix = new();
    public event Action<ChatMessage>? ChatMessageReceived;
    public event Action<ChatClear>? ChatCleared;
    public event Action<TwitchRaidEvent>? RaidReceived;
    public event Action<TwitchWatchStreakEvent>? WatchStreakReceived;
    public event Action<TwitchSubEvent>? SubReceived;
    public event Action<TwitchCheerEvent>? CheerReceived;
    public event Action<TwitchGiftEvent>? GiftReceived;
    public event Action<TwitchState>? StateChanged;
    public event Action<TwitchInfo>? Info;

    private readonly object _connectLock = new();
    private CancellationTokenSource _cts = new();
    private TcpClient? _tcp;
    private StreamReader? _reader;
    private StreamWriter? _writer;
    private Task? _loop;
    private string _accessToken = string.Empty;
    private string _login = string.Empty;
    private string _channel = string.Empty;
    private volatile TwitchState _state = TwitchState.Disconnected;
    private bool _sawJoin;
    private bool _sawMessage;

    private string? _cachedBroadcasterId;
    private string? _cachedModeratorId;
    private string? _lastKnownTitle;

    private readonly PendingRemodManager _remodManager;
    private readonly ConcurrentDictionary<string, (bool IsMod, bool IsLeadMod)> _chatterRoles = new(StringComparer.OrdinalIgnoreCase);
    private System.Threading.Timer? _remodTimer;
    private int _processingRemods;

    public PendingRemodManager RemodManager => _remodManager;
    private readonly ConcurrentDictionary<string, (string UserId, string Login, string DisplayName)> _knownChatters = new(StringComparer.OrdinalIgnoreCase);

    public Func<Task<string?>>? TokenRefreshRequested { get; set; }

    public void UpdateAccessToken(string accessToken)
    {
        if (!string.IsNullOrWhiteSpace(accessToken))
        {
            _accessToken = accessToken;
        }
    }

    private void RememberChatter(string userId, string login, string displayName)
    {
        var info = (userId, login, displayName);
        _knownChatters[userId] = info;
        _knownChatters[login] = info;
        _knownChatters[displayName] = info;
        var norm = TwitchPrivmsgParser.NormalizeArabic(displayName);
        if (!string.IsNullOrWhiteSpace(norm))
        {
            _knownChatters[norm] = info;
        }
    }

    private async Task<HttpResponseMessage> SendHelixWithRetryAsync(
        Func<HttpRequestMessage> requestFactory,
        CancellationToken cancellationToken = default)
    {
        var request = requestFactory();
        AddHelixHeaders(request);
        var response = await Helix.SendAsync(request, cancellationToken).ConfigureAwait(false);

        if (response.StatusCode == HttpStatusCode.Unauthorized && TokenRefreshRequested != null)
        {
            response.Dispose();
            string? newToken = null;
            try
            {
                newToken = await TokenRefreshRequested().ConfigureAwait(false);
            }
            catch
            {
                // ignore
            }

            if (!string.IsNullOrWhiteSpace(newToken))
            {
                _accessToken = newToken;
                var retryRequest = requestFactory();
                AddHelixHeaders(retryRequest);
                return await Helix.SendAsync(retryRequest, cancellationToken).ConfigureAwait(false);
            }

            var finalRequest = requestFactory();
            AddHelixHeaders(finalRequest);
            return await Helix.SendAsync(finalRequest, cancellationToken).ConfigureAwait(false);
        }

        return response;
    }

    public TwitchIrcClient(string? pendingRemodsPath = null)
    {
        _remodManager = new PendingRemodManager(pendingRemodsPath);
        var dataDir = !string.IsNullOrWhiteSpace(pendingRemodsPath)
            ? Path.GetDirectoryName(Path.GetFullPath(pendingRemodsPath)) ?? "."
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "StreamerHub");
        _knownLeadMods = new KnownLeadModsStore(Path.Combine(dataDir, "known_lead_mods.json"));
    }

    private readonly KnownLeadModsStore _knownLeadMods;

    /// <summary>Called after Lead Moderator was given back, so the app keeps knowing this person is a lead mod.</summary>
    public void RememberLeadMod(string login) => _knownLeadMods.Set(null, CleanUsername(login), true);

    public TwitchState State => _state;

    public void Connect(string accessToken, string login, string? channel = null)
    {
        lock (_connectLock)
        {
            _accessToken = accessToken;
            _login = login.ToLowerInvariant();
            _channel = string.IsNullOrWhiteSpace(channel) ? _login : channel.Trim().ToLowerInvariant();
            _cachedBroadcasterId = null;
            _cachedModeratorId = null;
            _lastKnownTitle = null;
            if (_loop is { IsCompleted: false })
            {
                _cts.Cancel();
                try
                {
                    _tcp?.Close();
                }
                catch
                {
                }
                try
                {
                    _loop.GetAwaiter().GetResult();
                }
                catch
                {
                }
            }
            _cts = new CancellationTokenSource();
            _loop = Task.Run(LoopAsync);
        }
    }

    public void Disconnect()
    {
        _cts.Cancel();
        _cachedBroadcasterId = null;
        _cachedModeratorId = null;
        _lastKnownTitle = null;
        try
        {
            _tcp?.Close();
        }
        catch
        {
        }
    }

    public async Task<bool> SendChatMessageAsync(string message)
    {
        if (string.IsNullOrWhiteSpace(message) || string.IsNullOrWhiteSpace(_login)) return false;
        var trimmed = message.Trim();
        if (trimmed.Length > 500) trimmed = trimmed[..500];
        return await SendAsync($"PRIVMSG #{_channel} :{trimmed}").ConfigureAwait(false);
    }

    private async Task<(string? Id, string? Error)> GetBroadcasterIdAsync(CancellationToken cancellationToken = default)
    {
        if (!string.IsNullOrWhiteSpace(_cachedBroadcasterId)) return (_cachedBroadcasterId, null);
        if (string.IsNullOrWhiteSpace(_login) || string.IsNullOrWhiteSpace(_accessToken)) return (null, "TWITCH SESSION IS NOT READY");

        try
        {
            var channelToQuery = string.IsNullOrWhiteSpace(_channel) ? _login : _channel;
            using var userResponse = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Get, $"https://api.twitch.tv/helix/users?login={Uri.EscapeDataString(channelToQuery)}"),
                cancellationToken).ConfigureAwait(false);
            if (!userResponse.IsSuccessStatusCode) return (null, await ReadHelixErrorAsync(userResponse).ConfigureAwait(false));
            using var userDoc = JsonDocument.Parse(await userResponse.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
            var users = userDoc.RootElement.GetProperty("data");
            if (users.GetArrayLength() == 0) return (null, "BROADCASTER USER NOT FOUND");
            var userId = users[0].GetProperty("id").GetString();
            if (string.IsNullOrWhiteSpace(userId)) return (null, "BROADCASTER ID NOT FOUND");
            _cachedBroadcasterId = userId;
            return (userId, null);
        }
        catch (Exception ex)
        {
            return (null, ex.Message);
        }
    }

    private async Task<(string? Id, string? Error)> GetModeratorIdAsync(CancellationToken cancellationToken = default)
    {
        if (!string.IsNullOrWhiteSpace(_cachedModeratorId)) return (_cachedModeratorId, null);
        if (string.IsNullOrWhiteSpace(_login) || string.IsNullOrWhiteSpace(_accessToken)) return (null, "TWITCH SESSION IS NOT READY");

        if (string.Equals(_channel, _login, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(_cachedBroadcasterId))
        {
            _cachedModeratorId = _cachedBroadcasterId;
            return (_cachedModeratorId, null);
        }

        try
        {
            using var userResponse = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Get, $"https://api.twitch.tv/helix/users?login={Uri.EscapeDataString(_login)}"),
                cancellationToken).ConfigureAwait(false);
            if (!userResponse.IsSuccessStatusCode) return (null, await ReadHelixErrorAsync(userResponse).ConfigureAwait(false));
            using var userDoc = JsonDocument.Parse(await userResponse.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
            var users = userDoc.RootElement.GetProperty("data");
            if (users.GetArrayLength() == 0) return (null, "MODERATOR USER NOT FOUND");
            var userId = users[0].GetProperty("id").GetString();
            if (string.IsNullOrWhiteSpace(userId)) return (null, "MODERATOR ID NOT FOUND");
            _cachedModeratorId = userId;
            return (userId, null);
        }
        catch (Exception ex)
        {
            return (null, ex.Message);
        }
    }

    public async Task<(bool Ok, string? Title, string? Error)> GetChannelTitleAsync()
    {
        var (userId, error) = await GetBroadcasterIdAsync().ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(userId)) return (false, null, error ?? "BROADCASTER ID NOT FOUND");

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Get, $"https://api.twitch.tv/helix/channels?broadcaster_id={Uri.EscapeDataString(userId)}")).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode) return (false, null, await ReadHelixErrorAsync(response).ConfigureAwait(false));
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync().ConfigureAwait(false));
            var data = doc.RootElement.GetProperty("data");
            if (data.GetArrayLength() == 0) return (false, null, "CHANNEL NOT FOUND");
            var title = data[0].TryGetProperty("title", out var titleProp) ? titleProp.GetString() : null;
            if (title is not null) _lastKnownTitle = title;
            return (true, title, null);
        }
        catch (Exception ex)
        {
            return (false, null, ex.Message);
        }
    }

    public void SetLastKnownTitle(string? title)
    {
        _lastKnownTitle = title;
    }

    public async Task<(bool Ok, string? Error)> UpdateChannelTitleAsync(string title, string? gameId = null)
    {
        if (string.IsNullOrWhiteSpace(title)) return (false, "EMPTY TITLE");
        var trimmed = title.Trim();
        if (trimmed.Length > 140) trimmed = trimmed[..140];

        var (userId, error) = await GetBroadcasterIdAsync().ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(userId)) return (false, error ?? "BROADCASTER ID NOT FOUND");

        try
        {
            using var updateResponse = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Patch, $"https://api.twitch.tv/helix/channels?broadcaster_id={Uri.EscapeDataString(userId)}")
                {
                    Content = new StringContent(
                        string.IsNullOrWhiteSpace(gameId)
                            ? JsonSerializer.Serialize(new { title = trimmed })
                            : JsonSerializer.Serialize(new { title = trimmed, game_id = gameId.Trim() }),
                        Encoding.UTF8,
                        "application/json"),
                }).ConfigureAwait(false);
            if (updateResponse.IsSuccessStatusCode)
            {
                _lastKnownTitle = trimmed;
                return (true, null);
            }
            return (false, await ReadHelixErrorAsync(updateResponse).ConfigureAwait(false));
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }

    public async Task<(IReadOnlyList<TwitchCategory> Items, string? Error)> SearchCategoriesAsync(string query, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(query)) return (Array.Empty<TwitchCategory>(), null);
        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Get, $"https://api.twitch.tv/helix/search/categories?query={Uri.EscapeDataString(query.Trim())}&first=10"),
                ct).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode) return (Array.Empty<TwitchCategory>(), await ReadHelixErrorAsync(response).ConfigureAwait(false));
            using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
            return (ParseCategorySearch(document.RootElement), null);
        }
        catch (Exception ex)
        {
            return (Array.Empty<TwitchCategory>(), ex.Message);
        }
    }

    public static IReadOnlyList<TwitchCategory> ParseCategorySearch(JsonElement root)
    {
        var list = new List<TwitchCategory>();
        if (!root.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Array) return list;
        foreach (var item in data.EnumerateArray())
        {
            var id = item.TryGetProperty("id", out var idProp) ? idProp.GetString() : null;
            var name = item.TryGetProperty("name", out var nameProp) ? nameProp.GetString() : null;
            if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(name)) continue;
            var art = item.TryGetProperty("box_art_url", out var artProp) ? artProp.GetString() : null;
            art = string.IsNullOrWhiteSpace(art) ? null : art.Replace("{width}", "52").Replace("{height}", "72");
            list.Add(new TwitchCategory(id, name, art));
        }
        return list;
    }

    public async Task<(bool Ok, string? Error)> SetCategoryAsync(string gameId)
    {
        if (string.IsNullOrWhiteSpace(gameId)) return (false, "EMPTY CATEGORY");

        var (userId, error) = await GetBroadcasterIdAsync().ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(userId)) return (false, error ?? "BROADCASTER ID NOT FOUND");

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Patch, $"https://api.twitch.tv/helix/channels?broadcaster_id={Uri.EscapeDataString(userId)}")
                {
                    Content = new StringContent(JsonSerializer.Serialize(new { game_id = gameId.Trim() }), Encoding.UTF8, "application/json"),
                }).ConfigureAwait(false);
            return response.IsSuccessStatusCode ? (true, null) : (false, await ReadHelixErrorAsync(response).ConfigureAwait(false));
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }

    public async Task<IReadOnlyDictionary<string, string?>> GetUserProfileImagesAsync(
        IReadOnlyList<string> userIds,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(userIds);
        if (userIds.Count is < 1 or > 100) throw new ArgumentOutOfRangeException(nameof(userIds), "Helix user lookups accept between 1 and 100 IDs.");
        if (string.IsNullOrWhiteSpace(_accessToken)) throw new InvalidOperationException("TWITCH SESSION IS NOT READY");

        var query = string.Join("&", userIds.Select(userId => $"id={Uri.EscapeDataString(userId)}"));
        using var response = await SendHelixWithRetryAsync(
            () => new HttpRequestMessage(HttpMethod.Get, $"https://api.twitch.tv/helix/users?{query}"),
            cancellationToken).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode) throw new HttpRequestException(await ReadHelixErrorAsync(response).ConfigureAwait(false));

        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
        var profiles = new Dictionary<string, string?>(StringComparer.Ordinal);
        foreach (var user in document.RootElement.GetProperty("data").EnumerateArray())
        {
            var userId = user.GetProperty("id").GetString();
            if (string.IsNullOrWhiteSpace(userId)) continue;
            profiles[userId] = user.TryGetProperty("profile_image_url", out var avatar)
                ? avatar.GetString()
                : null;
        }

        return profiles;
    }

    public async Task<(bool Ok, string? UserId, string? Login, string? DisplayName, string? AvatarUrl, string? Error)> CheckUserProfileAsync(
        string? usernameOrId,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(_accessToken))
        {
            return (false, null, null, null, null, "TWITCH SESSION IS NOT READY (NOT LOGGED IN)");
        }

        var target = usernameOrId?.Trim().TrimStart('@');
        if (string.IsNullOrWhiteSpace(target)) target = _login;
        if (string.IsNullOrWhiteSpace(target))
        {
            return (false, null, null, null, null, "NO USERNAME PROVIDED AND CHANNEL LOGIN UNKNOWN");
        }

        // 1. Check in-memory known chatters cache first
        if (_knownChatters.TryGetValue(target, out var known))
        {
            return (true, known.UserId, known.Login, known.DisplayName, null, null);
        }
        var norm = TwitchPrivmsgParser.NormalizeArabic(target);
        if (!string.IsNullOrWhiteSpace(norm) && _knownChatters.TryGetValue(norm, out known))
        {
            return (true, known.UserId, known.Login, known.DisplayName, null, null);
        }

        var isDigits = target.All(char.IsDigit);
        var isNonAscii = target.Any(c => c > 127);

        try
        {
            if (isDigits || !isNonAscii)
            {
                var param = isDigits ? $"id={Uri.EscapeDataString(target)}" : $"login={Uri.EscapeDataString(target)}";
                using var response = await SendHelixWithRetryAsync(
                    () => new HttpRequestMessage(HttpMethod.Get, $"https://api.twitch.tv/helix/users?{param}"),
                    cancellationToken).ConfigureAwait(false);
                if (response.IsSuccessStatusCode)
                {
                    using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
                    var data = document.RootElement.GetProperty("data");
                    if (data.GetArrayLength() > 0)
                    {
                        var user = data[0];
                        var userId = user.GetProperty("id").GetString();
                        var login = user.GetProperty("login").GetString();
                        var displayName = user.TryGetProperty("display_name", out var dn) ? dn.GetString() : login;
                        var avatarUrl = user.TryGetProperty("profile_image_url", out var av) ? av.GetString() : null;

                        if (!string.IsNullOrWhiteSpace(userId) && !string.IsNullOrWhiteSpace(login))
                        {
                            RememberChatter(userId, login, displayName ?? login);
                        }

                        return (true, userId, login, displayName, avatarUrl, null);
                    }
                }
            }

            // Fallback for non-ASCII (e.g. Arabic display names) or if direct lookup returned no user:
            // Query Helix search/channels which indexes localized display names
            using var searchResp = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Get, $"https://api.twitch.tv/helix/search/channels?query={Uri.EscapeDataString(target)}&first=10"),
                cancellationToken).ConfigureAwait(false);
            if (searchResp.IsSuccessStatusCode)
            {
                using var searchDoc = JsonDocument.Parse(await searchResp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
                var channels = searchDoc.RootElement.GetProperty("data");
                string? matchedChannelId = null;
                string? matchedLogin = null;
                string? matchedDisplayName = null;
                string? matchedThumbnail = null;

                var normTarget = TwitchPrivmsgParser.NormalizeArabic(target);
                foreach (var channel in channels.EnumerateArray())
                {
                    var chId = channel.GetProperty("id").GetString();
                    var chLogin = channel.TryGetProperty("broadcaster_login", out var bl) ? bl.GetString() : null;
                    var chDisplay = channel.TryGetProperty("display_name", out var cd) ? cd.GetString() : chLogin;
                    var chThumb = channel.TryGetProperty("thumbnail_url", out var tu) ? tu.GetString() : null;

                    if (string.Equals(chDisplay, target, StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(chLogin, target, StringComparison.OrdinalIgnoreCase) ||
                        (!string.IsNullOrEmpty(normTarget) && TwitchPrivmsgParser.NormalizeArabic(chDisplay ?? string.Empty) == normTarget))
                    {
                        matchedChannelId = chId;
                        matchedLogin = chLogin;
                        matchedDisplayName = chDisplay;
                        matchedThumbnail = chThumb;
                        break;
                    }

                    if (matchedChannelId == null && isNonAscii)
                    {
                        matchedChannelId = chId;
                        matchedLogin = chLogin;
                        matchedDisplayName = chDisplay;
                        matchedThumbnail = chThumb;
                    }
                }

                if (!string.IsNullOrWhiteSpace(matchedChannelId))
                {
                    // Fetch full profile by ID to obtain official avatar and user info
                    using var userByIdResp = await SendHelixWithRetryAsync(
                        () => new HttpRequestMessage(HttpMethod.Get, $"https://api.twitch.tv/helix/users?id={Uri.EscapeDataString(matchedChannelId)}"),
                        cancellationToken).ConfigureAwait(false);
                    if (userByIdResp.IsSuccessStatusCode)
                    {
                        using var userByIdDoc = JsonDocument.Parse(await userByIdResp.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
                        var uData = userByIdDoc.RootElement.GetProperty("data");
                        if (uData.GetArrayLength() > 0)
                        {
                            var u = uData[0];
                            var uId = u.GetProperty("id").GetString();
                            var uLog = u.GetProperty("login").GetString();
                            var uDisp = u.TryGetProperty("display_name", out var ud) ? ud.GetString() : uLog;
                            var uAv = u.TryGetProperty("profile_image_url", out var ua) ? ua.GetString() : matchedThumbnail;
                            if (!string.IsNullOrWhiteSpace(uId) && !string.IsNullOrWhiteSpace(uLog))
                            {
                                RememberChatter(uId, uLog, uDisp ?? uLog);
                            }
                            return (true, uId, uLog, uDisp, uAv, null);
                        }
                    }
                    if (!string.IsNullOrWhiteSpace(matchedChannelId) && !string.IsNullOrWhiteSpace(matchedLogin))
                    {
                        RememberChatter(matchedChannelId, matchedLogin, matchedDisplayName ?? matchedLogin);
                    }
                    return (true, matchedChannelId, matchedLogin, matchedDisplayName, matchedThumbnail, null);
                }
            }

            return (false, null, target, null, null, $"TWITCH USER NOT FOUND: {target}");
        }
        catch (Exception ex)
        {
            return (false, null, target, null, null, ex.Message);
        }
    }

    private async Task<(bool Ok, string? UserId, string? Login, string? Error)> ResolveTargetUserAsync(
        string cleanTarget,
        CancellationToken cancellationToken)
    {
        if (cleanTarget.All(char.IsDigit))
        {
            if (_knownChatters.TryGetValue(cleanTarget, out var known))
            {
                return (true, cleanTarget, known.Login, null);
            }
            return (true, cleanTarget, cleanTarget, null);
        }

        if (_knownChatters.TryGetValue(cleanTarget, out var knownUser))
        {
            return (true, knownUser.UserId, knownUser.Login, null);
        }

        var norm = TwitchPrivmsgParser.NormalizeArabic(cleanTarget);
        if (!string.IsNullOrWhiteSpace(norm) && _knownChatters.TryGetValue(norm, out knownUser))
        {
            return (true, knownUser.UserId, knownUser.Login, null);
        }

        var profile = await CheckUserProfileAsync(cleanTarget, cancellationToken).ConfigureAwait(false);
        if (!profile.Ok || string.IsNullOrWhiteSpace(profile.UserId))
        {
            return (false, null, null, profile.Error ?? "USER_NOT_FOUND");
        }

        return (true, profile.UserId, profile.Login ?? cleanTarget, null);
    }

    public async Task<(bool Ok, IReadOnlyList<TwitchRewardInfo> Rewards, string? Error)> GetCustomRewardsAsync(
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(_accessToken))
        {
            return (false, Array.Empty<TwitchRewardInfo>(), "TWITCH SESSION IS NOT READY (NOT LOGGED IN)");
        }

        var (userId, error) = await GetBroadcasterIdAsync().ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(userId))
        {
            return (false, Array.Empty<TwitchRewardInfo>(), error ?? "BROADCASTER ID NOT FOUND");
        }

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Get, $"https://api.twitch.tv/helix/channel_points/custom_rewards?broadcaster_id={Uri.EscapeDataString(userId)}"),
                cancellationToken).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
            {
                return (false, Array.Empty<TwitchRewardInfo>(), await ReadHelixErrorAsync(response).ConfigureAwait(false));
            }

            using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
            var list = new List<TwitchRewardInfo>();
            if (document.RootElement.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Array)
            {
                foreach (var reward in data.EnumerateArray())
                {
                    var id = reward.TryGetProperty("id", out var idProp) ? idProp.GetString() ?? string.Empty : string.Empty;
                    var title = reward.TryGetProperty("title", out var titleProp) ? titleProp.GetString() ?? string.Empty : string.Empty;
                    var cost = reward.TryGetProperty("cost", out var costProp) && costProp.TryGetInt32(out var c) ? c : 0;
                    var prompt = reward.TryGetProperty("prompt", out var promptProp) ? promptProp.GetString() : null;
                    var userInputRequired = reward.TryGetProperty("is_user_input_required", out var inputProp) && inputProp.GetBoolean();

                    if (!string.IsNullOrWhiteSpace(id) && !string.IsNullOrWhiteSpace(title))
                    {
                        list.Add(new TwitchRewardInfo
                        {
                            Id = id,
                            Title = title,
                            Cost = cost,
                            Prompt = prompt,
                            UserInputRequired = userInputRequired,
                        });
                    }
                }
            }

            return (true, list, null);
        }
        catch (Exception ex)
        {
            return (false, Array.Empty<TwitchRewardInfo>(), ex.Message);
        }
    }

    private static string CleanUsername(string? input)
    {
        if (string.IsNullOrWhiteSpace(input)) return string.Empty;
        var firstWord = input.Trim().Split(new[] { ' ', '\t', '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)[0];
        var cleaned = firstWord.TrimStart('@', '!', '#').TrimEnd(',', ':', ';', '.');
        if (cleaned.Contains(';') || cleaned.Contains('='))
        {
            return string.Empty;
        }
        return cleaned;
    }

    private void EnsureRemodTimerStarted()
    {
        if (_remodTimer is not null) return;
        _remodTimer = new System.Threading.Timer(_ => _ = ProcessPendingRemodsAsync(), null, TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(2));
    }

    private async Task ProcessPendingRemodsAsync()
    {
        if (_state != TwitchState.Connected || string.IsNullOrWhiteSpace(_accessToken)) return;
        if (Interlocked.CompareExchange(ref _processingRemods, 1, 0) != 0) return;

        try
        {
            await _remodManager.ProcessDueRemodsAsync(
                async (targetUserId, ct) => await CheckIsModeratorAsync(targetUserId, ct).ConfigureAwait(false),
                async (targetUserId, ct) => await ModUserAsync(targetUserId, ct).ConfigureAwait(false),
                (entry, success, error) =>
                {
                    if (success)
                    {
                        var safeLogin = CleanUsername(entry.TargetLogin);
                        if (string.IsNullOrWhiteSpace(safeLogin) && !string.IsNullOrWhiteSpace(entry.TargetUserId))
                        {
                            if (_knownChatters.TryGetValue(entry.TargetUserId, out var known))
                            {
                                safeLogin = CleanUsername(known.Login);
                            }
                        }

                        Info?.Invoke(new TwitchInfo("remod-success", !string.IsNullOrWhiteSpace(safeLogin) ? safeLogin : entry.TargetUserId));
                        if (!string.IsNullOrWhiteSpace(safeLogin))
                        {
                            if (entry.WasLeadMod)
                            {
                                // Twitch has no API to give Lead Moderator back, so the streamer is reminded in the app (never in chat)
                                Info?.Invoke(new TwitchInfo("remod-lead-mod-notice", safeLogin));
                            }
                        }
                        else
                        {
                            Info?.Invoke(new TwitchInfo("remod-warning", $"Moderator privileges restored for user ID {entry.TargetUserId}, but username was missing or invalid."));
                        }
                    }
                    else
                    {
                        Info?.Invoke(new TwitchInfo("remod-status", $"{entry.TargetLogin}: {error}"));
                    }
                    return Task.CompletedTask;
                },
                _cts.Token).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            Info?.Invoke(new TwitchInfo("remod-error", ex.Message));
        }
        finally
        {
            Interlocked.Exchange(ref _processingRemods, 0);
        }
    }

    public async Task<(bool Ok, bool IsMod, string? Error)> CheckIsModeratorAsync(string targetUsernameOrId, CancellationToken cancellationToken = default)
    {
        var cleanTarget = CleanUsername(targetUsernameOrId);
        if (string.IsNullOrWhiteSpace(cleanTarget)) return (false, false, "EMPTY_TARGET");

        var (userId, error) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(userId)) return (false, false, error ?? "BROADCASTER_ID_NOT_FOUND");

        var (targetResolved, targetUserId, _, targetErr) = await ResolveTargetUserAsync(cleanTarget, cancellationToken).ConfigureAwait(false);
        if (!targetResolved || string.IsNullOrWhiteSpace(targetUserId))
        {
            return (false, false, targetErr ?? "USER_NOT_FOUND");
        }

        if (string.Equals(targetUserId, userId, StringComparison.OrdinalIgnoreCase))
        {
            return (true, false, null);
        }

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Get, $"https://api.twitch.tv/helix/moderation/moderators?broadcaster_id={Uri.EscapeDataString(userId)}&user_id={Uri.EscapeDataString(targetUserId)}"),
                cancellationToken).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
            {
                return (false, false, await ReadHelixErrorAsync(response).ConfigureAwait(false));
            }

            using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
            if (document.RootElement.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Array)
            {
                var isMod = data.GetArrayLength() > 0;
                return (true, isMod, null);
            }

            return (true, false, null);
        }
        catch (Exception ex)
        {
            return (false, false, ex.Message);
        }
    }

    public async Task<(bool Ok, string? Error)> TimeoutUserAsync(string targetUsernameOrId, int durationSeconds, string? reason = null, CancellationToken cancellationToken = default)
    {
        var cleanTarget = CleanUsername(targetUsernameOrId);
        if (string.IsNullOrWhiteSpace(cleanTarget)) return (false, "EMPTY_TARGET");

        var (ok, error) = await TimeoutUserDirectAsync(cleanTarget, durationSeconds, reason, cleanTarget, cancellationToken).ConfigureAwait(false);
        if (ok) return (true, null);

        if (error != null && error.Contains("moderator", StringComparison.OrdinalIgnoreCase))
        {
            var smartResult = await SmartModTimeoutAsync(cleanTarget, durationSeconds, reason, cancellationToken).ConfigureAwait(false);
            return (smartResult.Ok, smartResult.Error);
        }

        return (false, error);
    }

    private async Task<(bool Ok, string? Error)> TimeoutUserDirectAsync(string targetUserIdOrLogin, int durationSeconds, string? reason, string fallbackLogin, CancellationToken cancellationToken)
    {
        var cleanTarget = CleanUsername(targetUserIdOrLogin);
        if (string.IsNullOrWhiteSpace(cleanTarget)) return (false, "EMPTY_TARGET");

        var (broadcasterId, bErr) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(broadcasterId)) return (false, bErr ?? "BROADCASTER_ID_NOT_FOUND");

        var (moderatorId, mErr) = await GetModeratorIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(moderatorId)) return (false, mErr ?? "MODERATOR_ID_NOT_FOUND");

        var (targetResolved, targetUserId, resolvedLogin, targetErr) = await ResolveTargetUserAsync(cleanTarget, cancellationToken).ConfigureAwait(false);
        if (!targetResolved || string.IsNullOrWhiteSpace(targetUserId))
        {
            return (false, targetErr ?? "USER_NOT_FOUND");
        }

        var effectiveLogin = resolvedLogin ?? fallbackLogin;

        if (string.Equals(targetUserId, broadcasterId, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(effectiveLogin, _channel, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(cleanTarget, _channel, StringComparison.OrdinalIgnoreCase))
        {
            return (false, "CANNOT_TIMEOUT_BROADCASTER");
        }

        var duration = Math.Clamp(durationSeconds, 1, 1209600);
        var safeReason = string.IsNullOrWhiteSpace(reason) ? "Timed out via Streamer Hub" : reason.Trim();
        if (safeReason.Length > 500) safeReason = safeReason[..500];

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Post, $"https://api.twitch.tv/helix/moderation/bans?broadcaster_id={Uri.EscapeDataString(broadcasterId)}&moderator_id={Uri.EscapeDataString(moderatorId)}")
                {
                    Content = new StringContent(JsonSerializer.Serialize(new
                    {
                        data = new
                        {
                            user_id = targetUserId,
                            duration = duration,
                            reason = safeReason,
                        }
                    }), Encoding.UTF8, "application/json")
                },
                cancellationToken).ConfigureAwait(false);

            if (response.IsSuccessStatusCode)
            {
                ChatCleared?.Invoke(new ChatClear(ChatClearScope.User, targetUserId));
                if (!string.IsNullOrWhiteSpace(effectiveLogin) && !string.Equals(effectiveLogin, targetUserId, StringComparison.OrdinalIgnoreCase))
                {
                    ChatCleared?.Invoke(new ChatClear(ChatClearScope.User, effectiveLogin));
                }
                return (true, null);
            }

            return (false, await ReadHelixErrorAsync(response).ConfigureAwait(false));
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }

    public async Task<(bool Ok, string? Error)> BanUserAsync(string targetUsernameOrId, string? reason = null, CancellationToken cancellationToken = default)
    {
        var cleanTarget = CleanUsername(targetUsernameOrId);
        if (string.IsNullOrWhiteSpace(cleanTarget)) return (false, "EMPTY_TARGET");

        var (broadcasterId, bErr) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(broadcasterId)) return (false, bErr ?? "BROADCASTER_ID_NOT_FOUND");

        var (moderatorId, mErr) = await GetModeratorIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(moderatorId)) return (false, mErr ?? "MODERATOR_ID_NOT_FOUND");

        var (targetResolved, targetUserId, resolvedLogin, targetErr) = await ResolveTargetUserAsync(cleanTarget, cancellationToken).ConfigureAwait(false);
        if (!targetResolved || string.IsNullOrWhiteSpace(targetUserId))
        {
            return (false, targetErr ?? "USER_NOT_FOUND");
        }

        if (string.Equals(targetUserId, broadcasterId, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(resolvedLogin, _channel, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(cleanTarget, _channel, StringComparison.OrdinalIgnoreCase))
        {
            return (false, "CANNOT_BAN_BROADCASTER");
        }

        var safeReason = string.IsNullOrWhiteSpace(reason) ? "Banned via Streamer Hub" : reason.Trim();
        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Post, $"https://api.twitch.tv/helix/moderation/bans?broadcaster_id={Uri.EscapeDataString(broadcasterId)}&moderator_id={Uri.EscapeDataString(moderatorId)}")
                {
                    Content = new StringContent(JsonSerializer.Serialize(new
                    {
                        data = new { user_id = targetUserId, reason = safeReason }
                    }), Encoding.UTF8, "application/json")
                },
                cancellationToken).ConfigureAwait(false);

            if (response.IsSuccessStatusCode)
            {
                ChatCleared?.Invoke(new ChatClear(ChatClearScope.User, targetUserId));
                if (!string.IsNullOrWhiteSpace(resolvedLogin) && !string.Equals(resolvedLogin, targetUserId, StringComparison.OrdinalIgnoreCase))
                {
                    ChatCleared?.Invoke(new ChatClear(ChatClearScope.User, resolvedLogin));
                }
                return (true, null);
            }

            return (false, await ReadHelixErrorAsync(response).ConfigureAwait(false));
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }

    public async Task<(bool Ok, string? Error)> UnbanUserAsync(string targetUsernameOrId, CancellationToken cancellationToken = default)
    {
        var cleanTarget = CleanUsername(targetUsernameOrId);
        if (string.IsNullOrWhiteSpace(cleanTarget)) return (false, "EMPTY_TARGET");

        var (broadcasterId, bErr) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(broadcasterId)) return (false, bErr ?? "BROADCASTER_ID_NOT_FOUND");

        var (moderatorId, mErr) = await GetModeratorIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(moderatorId)) return (false, mErr ?? "MODERATOR_ID_NOT_FOUND");

        var (targetResolved, targetUserId, _, targetErr) = await ResolveTargetUserAsync(cleanTarget, cancellationToken).ConfigureAwait(false);
        if (!targetResolved || string.IsNullOrWhiteSpace(targetUserId))
        {
            return (false, targetErr ?? "USER_NOT_FOUND");
        }

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Delete, $"https://api.twitch.tv/helix/moderation/bans?broadcaster_id={Uri.EscapeDataString(broadcasterId)}&moderator_id={Uri.EscapeDataString(moderatorId)}&user_id={Uri.EscapeDataString(targetUserId)}"),
                cancellationToken).ConfigureAwait(false);
            if (response.IsSuccessStatusCode) return (true, null);

            return (false, await ReadHelixErrorAsync(response).ConfigureAwait(false));
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }

    public async Task<(bool Ok, string? Error)> ModUserAsync(string targetUsernameOrId, CancellationToken cancellationToken = default)
    {
        var cleanTarget = CleanUsername(targetUsernameOrId);
        if (string.IsNullOrWhiteSpace(cleanTarget)) return (false, "EMPTY_TARGET");

        var (broadcasterId, bErr) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(broadcasterId)) return (false, bErr ?? "BROADCASTER_ID_NOT_FOUND");

        var (targetResolved, targetUserId, _, targetErr) = await ResolveTargetUserAsync(cleanTarget, cancellationToken).ConfigureAwait(false);
        if (!targetResolved || string.IsNullOrWhiteSpace(targetUserId))
        {
            return (false, targetErr ?? "USER_NOT_FOUND");
        }

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Post, $"https://api.twitch.tv/helix/moderation/moderators?broadcaster_id={Uri.EscapeDataString(broadcasterId)}&user_id={Uri.EscapeDataString(targetUserId)}"),
                cancellationToken).ConfigureAwait(false);
            if (response.IsSuccessStatusCode) return (true, null);

            return (false, await ReadHelixErrorAsync(response).ConfigureAwait(false));
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }

    public async Task<(bool Ok, string? Error)> UnmodUserAsync(string targetUsernameOrId, CancellationToken cancellationToken = default)
    {
        var cleanTarget = CleanUsername(targetUsernameOrId);
        if (string.IsNullOrWhiteSpace(cleanTarget)) return (false, "EMPTY_TARGET");

        var (broadcasterId, bErr) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(broadcasterId)) return (false, bErr ?? "BROADCASTER_ID_NOT_FOUND");

        var (targetResolved, targetUserId, resolvedLogin, targetErr) = await ResolveTargetUserAsync(cleanTarget, cancellationToken).ConfigureAwait(false);
        if (!targetResolved || string.IsNullOrWhiteSpace(targetUserId))
        {
            return (false, targetErr ?? "USER_NOT_FOUND");
        }

        if (string.Equals(targetUserId, broadcasterId, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(resolvedLogin, _channel, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(cleanTarget, _channel, StringComparison.OrdinalIgnoreCase))
        {
            return (false, "CANNOT_UNMOD_BROADCASTER");
        }

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Delete, $"https://api.twitch.tv/helix/moderation/moderators?broadcaster_id={Uri.EscapeDataString(broadcasterId)}&user_id={Uri.EscapeDataString(targetUserId)}"),
                cancellationToken).ConfigureAwait(false);
            if (response.IsSuccessStatusCode) return (true, null);

            return (false, await ReadHelixErrorAsync(response).ConfigureAwait(false));
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }

    public async Task<(bool Ok, string? Error)> VipUserAsync(string targetUsernameOrId, CancellationToken cancellationToken = default)
    {
        var cleanTarget = CleanUsername(targetUsernameOrId);
        if (string.IsNullOrWhiteSpace(cleanTarget)) return (false, "EMPTY_TARGET");

        var (broadcasterId, bErr) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(broadcasterId)) return (false, bErr ?? "BROADCASTER_ID_NOT_FOUND");

        var (targetResolved, targetUserId, _, targetErr) = await ResolveTargetUserAsync(cleanTarget, cancellationToken).ConfigureAwait(false);
        if (!targetResolved || string.IsNullOrWhiteSpace(targetUserId))
        {
            return (false, targetErr ?? "USER_NOT_FOUND");
        }

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Post, $"https://api.twitch.tv/helix/channels/vips?broadcaster_id={Uri.EscapeDataString(broadcasterId)}&user_id={Uri.EscapeDataString(targetUserId)}"),
                cancellationToken).ConfigureAwait(false);
            if (response.IsSuccessStatusCode) return (true, null);

            return (false, await ReadHelixErrorAsync(response).ConfigureAwait(false));
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }

    public async Task<(bool Ok, string? Error)> UnvipUserAsync(string targetUsernameOrId, CancellationToken cancellationToken = default)
    {
        var cleanTarget = CleanUsername(targetUsernameOrId);
        if (string.IsNullOrWhiteSpace(cleanTarget)) return (false, "EMPTY_TARGET");

        var (broadcasterId, bErr) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(broadcasterId)) return (false, bErr ?? "BROADCASTER_ID_NOT_FOUND");

        var (targetResolved, targetUserId, _, targetErr) = await ResolveTargetUserAsync(cleanTarget, cancellationToken).ConfigureAwait(false);
        if (!targetResolved || string.IsNullOrWhiteSpace(targetUserId))
        {
            return (false, targetErr ?? "USER_NOT_FOUND");
        }

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Delete, $"https://api.twitch.tv/helix/channels/vips?broadcaster_id={Uri.EscapeDataString(broadcasterId)}&user_id={Uri.EscapeDataString(targetUserId)}"),
                cancellationToken).ConfigureAwait(false);
            if (response.IsSuccessStatusCode) return (true, null);

            return (false, await ReadHelixErrorAsync(response).ConfigureAwait(false));
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }

    /// <summary>Is this viewer a VIP of the channel? Helix GET /channels/vips (channel:manage:vips covers reading).</summary>
    public async Task<(bool Ok, bool IsVip, string? Error)> CheckIsVipAsync(string targetUsernameOrId, CancellationToken cancellationToken = default)
    {
        var cleanTarget = CleanUsername(targetUsernameOrId);
        if (string.IsNullOrWhiteSpace(cleanTarget)) return (false, false, "EMPTY_TARGET");

        var (broadcasterId, bErr) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(broadcasterId)) return (false, false, bErr ?? "BROADCASTER_ID_NOT_FOUND");

        var (targetResolved, targetUserId, _, targetErr) = await ResolveTargetUserAsync(cleanTarget, cancellationToken).ConfigureAwait(false);
        if (!targetResolved || string.IsNullOrWhiteSpace(targetUserId)) return (false, false, targetErr ?? "USER_NOT_FOUND");

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Get, $"https://api.twitch.tv/helix/channels/vips?broadcaster_id={Uri.EscapeDataString(broadcasterId)}&user_id={Uri.EscapeDataString(targetUserId)}"),
                cancellationToken).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode) return (false, false, await ReadHelixErrorAsync(response).ConfigureAwait(false));
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
            return (true, doc.RootElement.TryGetProperty("data", out var data) && data.GetArrayLength() > 0, null);
        }
        catch (Exception ex)
        {
            return (false, false, ex.Message);
        }
    }

    /// <summary>
    /// Pins a chat message at the top of the channel's chat (Helix PUT /chat/pins, generally available since May 2026).
    /// No duration = pinned until the stream ends; otherwise 30 to 1800 seconds. Needs moderator:manage:chat_messages.
    /// </summary>
    public async Task<(bool Ok, string? Error)> PinChatMessageAsync(string messageId, int? durationSeconds = null, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(messageId)) return (false, "EMPTY_MESSAGE_ID");

        var (broadcasterId, bErr) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(broadcasterId)) return (false, bErr ?? "BROADCASTER_ID_NOT_FOUND");

        var (moderatorId, mErr) = await GetModeratorIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(moderatorId)) return (false, mErr ?? "MODERATOR_ID_NOT_FOUND");

        var url = $"https://api.twitch.tv/helix/chat/pins?broadcaster_id={Uri.EscapeDataString(broadcasterId)}&moderator_id={Uri.EscapeDataString(moderatorId)}&message_id={Uri.EscapeDataString(messageId.Trim())}";
        if (durationSeconds is int seconds) url += $"&duration_seconds={Math.Clamp(seconds, 30, 1800)}";

        try
        {
            using var response = await SendHelixWithRetryAsync(() => new HttpRequestMessage(HttpMethod.Put, url), cancellationToken).ConfigureAwait(false);
            if (response.IsSuccessStatusCode) return (true, null);
            // 409: this exact message is already pinned, which is what was asked for
            if (response.StatusCode == HttpStatusCode.Conflict) return (true, null);
            return (false, await ReadHelixErrorAsync(response).ConfigureAwait(false));
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }

    public async Task<(bool Ok, string? Error)> ClearChatAsync(CancellationToken cancellationToken = default)
    {
        var (broadcasterId, bErr) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(broadcasterId)) return (false, bErr ?? "BROADCASTER_ID_NOT_FOUND");

        var (moderatorId, mErr) = await GetModeratorIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(moderatorId)) return (false, mErr ?? "MODERATOR_ID_NOT_FOUND");

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Delete, $"https://api.twitch.tv/helix/moderation/chat?broadcaster_id={Uri.EscapeDataString(broadcasterId)}&moderator_id={Uri.EscapeDataString(moderatorId)}"),
                cancellationToken).ConfigureAwait(false);
            if (response.IsSuccessStatusCode) return (true, null);

            return (false, await ReadHelixErrorAsync(response).ConfigureAwait(false));
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }

    public async Task<(bool Ok, string? Error)> DeleteChatMessageAsync(string messageId, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(messageId)) return (false, "EMPTY_MESSAGE_ID");

        var (broadcasterId, bErr) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(broadcasterId)) return (false, bErr ?? "BROADCASTER_ID_NOT_FOUND");

        var (moderatorId, mErr) = await GetModeratorIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(moderatorId)) return (false, mErr ?? "MODERATOR_ID_NOT_FOUND");

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Delete, $"https://api.twitch.tv/helix/moderation/chat?broadcaster_id={Uri.EscapeDataString(broadcasterId)}&moderator_id={Uri.EscapeDataString(moderatorId)}&message_id={Uri.EscapeDataString(messageId.Trim())}"),
                cancellationToken).ConfigureAwait(false);
            if (response.IsSuccessStatusCode)
            {
                ChatCleared?.Invoke(new ChatClear(ChatClearScope.Message, messageId.Trim()));
                return (true, null);
            }

            return (false, await ReadHelixErrorAsync(response).ConfigureAwait(false));
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }

    public async Task<(bool Ok, string? Error)> SendShoutoutAsync(string targetUsernameOrId, CancellationToken cancellationToken = default)
    {
        var cleanTarget = CleanUsername(targetUsernameOrId);
        if (string.IsNullOrWhiteSpace(cleanTarget)) return (false, "EMPTY_TARGET");

        var (broadcasterId, bErr) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(broadcasterId)) return (false, bErr ?? "BROADCASTER_ID_NOT_FOUND");

        var (moderatorId, mErr) = await GetModeratorIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(moderatorId)) return (false, mErr ?? "MODERATOR_ID_NOT_FOUND");

        var (targetResolved, targetUserId, _, targetErr) = await ResolveTargetUserAsync(cleanTarget, cancellationToken).ConfigureAwait(false);
        if (!targetResolved || string.IsNullOrWhiteSpace(targetUserId))
        {
            return (false, targetErr ?? "USER_NOT_FOUND");
        }

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Post, $"https://api.twitch.tv/helix/chat/shoutouts?from_broadcaster_id={Uri.EscapeDataString(broadcasterId)}&to_broadcaster_id={Uri.EscapeDataString(targetUserId)}&moderator_id={Uri.EscapeDataString(moderatorId)}"),
                cancellationToken).ConfigureAwait(false);
            if (response.IsSuccessStatusCode) return (true, null);

            return (false, await ReadHelixErrorAsync(response).ConfigureAwait(false));
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }

    public async Task<(bool Ok, string? Id, string? Url, string? Title, string? Error)> CreateClipAsync(
        string? title = null,
        int? durationSeconds = null,
        bool hasDelay = false,
        CancellationToken cancellationToken = default)
    {
        var (broadcasterId, bErr) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(broadcasterId)) return (false, null, null, null, bErr ?? "BROADCASTER_ID_NOT_FOUND");

        var baseUrl = $"https://api.twitch.tv/helix/clips?broadcaster_id={Uri.EscapeDataString(broadcasterId)}";
        var cleanTitle = string.IsNullOrWhiteSpace(title) ? null : (title.Trim().Length > 100 ? title.Trim()[..100] : title.Trim());
        var extras = string.Empty;
        if (hasDelay) extras += "&has_delay=true";
        if (cleanTitle is not null) extras += $"&title={Uri.EscapeDataString(cleanTitle)}";
        if (durationSeconds is int length) extras += $"&duration={Math.Clamp(length, 5, 60)}";

        try
        {
            var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Post, baseUrl + extras),
                cancellationToken).ConfigureAwait(false);
            // A title or length Twitch does not accept must not stop the clip: try again with Twitch's own defaults.
            if (response.StatusCode == HttpStatusCode.BadRequest && extras.Length > 0)
            {
                response.Dispose();
                response = await SendHelixWithRetryAsync(
                    () => new HttpRequestMessage(HttpMethod.Post, baseUrl + (hasDelay ? "&has_delay=true" : string.Empty)),
                    cancellationToken).ConfigureAwait(false);
            }

            using (response)
            {
                if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                    return (false, null, null, null, "MISSING_SCOPE");
                if (response.StatusCode == HttpStatusCode.NotFound)
                    return (false, null, null, null, "CHANNEL_OFFLINE");
                if (!response.IsSuccessStatusCode)
                    return (false, null, null, null, await ReadHelixErrorAsync(response).ConfigureAwait(false));

                using var created = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
                var id = created.RootElement.GetProperty("data")[0].GetProperty("id").GetString();
                if (string.IsNullOrWhiteSpace(id)) return (false, null, null, null, "CLIP_ID_MISSING");

                // Twitch processes the clip for a few seconds. Wait (briefly) until it is listed so the link works, but
                // answer within ~8s either way: the clip exists as soon as Twitch accepted the request.
                string? madeTitle = cleanTitle;
                var url = $"https://clips.twitch.tv/{id}";
                for (var attempt = 0; attempt < 8; attempt++)
                {
                    await Task.Delay(1000, cancellationToken).ConfigureAwait(false);
                    using var lookup = await SendHelixWithRetryAsync(
                        () => new HttpRequestMessage(HttpMethod.Get, $"https://api.twitch.tv/helix/clips?id={Uri.EscapeDataString(id)}"),
                        cancellationToken).ConfigureAwait(false);
                    if (!lookup.IsSuccessStatusCode) continue;
                    using var listed = JsonDocument.Parse(await lookup.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
                    var data = listed.RootElement.GetProperty("data");
                    if (data.GetArrayLength() == 0) continue;
                    madeTitle = data[0].TryGetProperty("title", out var t) ? t.GetString() : madeTitle;
                    if (data[0].TryGetProperty("url", out var u) && !string.IsNullOrWhiteSpace(u.GetString())) url = u.GetString()!;
                    break;
                }

                return (true, id, url, madeTitle, null);
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return (false, null, null, null, ex.Message);
        }
    }

    public async Task<(bool Ok, IReadOnlyList<TwitchClipInfo> Clips, string? Login, string? DisplayName, string? Error)> GetClipsAsync(
        string targetUsernameOrId,
        DateTimeOffset? startedAt,
        CancellationToken cancellationToken = default)
    {
        var none = Array.Empty<TwitchClipInfo>();
        var cleanTarget = CleanUsername(targetUsernameOrId);
        if (string.IsNullOrWhiteSpace(cleanTarget)) return (false, none, null, null, "EMPTY_TARGET");

        var profile = await CheckUserProfileAsync(cleanTarget, cancellationToken).ConfigureAwait(false);
        if (!profile.Ok || string.IsNullOrWhiteSpace(profile.UserId))
            return (false, none, null, null, profile.Error ?? "USER_NOT_FOUND");

        var url = $"https://api.twitch.tv/helix/clips?broadcaster_id={Uri.EscapeDataString(profile.UserId)}&first=100";
        if (startedAt is { } from)
        {
            url += $"&started_at={Uri.EscapeDataString(from.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'"))}";
            url += $"&ended_at={Uri.EscapeDataString(DateTimeOffset.UtcNow.AddMinutes(1).UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'"))}";
        }

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Get, url),
                cancellationToken).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
                return (false, none, profile.Login, profile.DisplayName, await ReadHelixErrorAsync(response).ConfigureAwait(false));

            using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
            var clips = new List<TwitchClipInfo>();
            if (document.RootElement.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Array)
            {
                foreach (var clip in data.EnumerateArray())
                {
                    var id = clip.TryGetProperty("id", out var idProp) ? idProp.GetString() : null;
                    if (string.IsNullOrWhiteSpace(id)) continue;

                    clips.Add(new TwitchClipInfo(
                        id,
                        clip.TryGetProperty("title", out var title) ? title.GetString() ?? string.Empty : string.Empty,
                        clip.TryGetProperty("duration", out var duration) && duration.TryGetDouble(out var seconds) ? seconds : 0,
                        clip.TryGetProperty("view_count", out var views) && views.TryGetInt32(out var count) ? count : 0,
                        clip.TryGetProperty("created_at", out var created) && DateTimeOffset.TryParse(created.GetString(), out var at) ? at : DateTimeOffset.MinValue,
                        clip.TryGetProperty("creator_name", out var creator) ? creator.GetString() : null,
                        clip.TryGetProperty("broadcaster_name", out var broadcaster) ? broadcaster.GetString() : null,
                        clip.TryGetProperty("thumbnail_url", out var thumb) ? thumb.GetString() : null));
                }
            }

            return (true, clips, profile.Login, profile.DisplayName, null);
        }
        catch (Exception ex)
        {
            return (false, none, profile.Login, profile.DisplayName, ex.Message);
        }
    }

    public async Task<(bool Ok, TwitchClipInfo? Clip, string? BroadcasterId, string? BroadcasterLogin, bool IsOwnChannel, string? Error)> GetClipByIdAsync(
        string slug,
        CancellationToken cancellationToken = default)
    {
        if (!ClipLookup.IsValidSlug(slug)) return (false, null, null, null, false, "BAD_CLIP");
        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Get, $"https://api.twitch.tv/helix/clips?id={Uri.EscapeDataString(slug)}"),
                cancellationToken).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
                return (false, null, null, null, false, await ReadHelixErrorAsync(response).ConfigureAwait(false));

            var (clip, broadcasterId) = ClipLookup.ParseFirst(await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
            if (clip is null) return (false, null, null, null, false, "NOT_FOUND");

            // The login is what the streamer types in the blocked list; display names can be in any script
            string? login = null;
            if (!string.IsNullOrWhiteSpace(broadcasterId))
            {
                var profile = await CheckUserProfileAsync(broadcasterId, cancellationToken).ConfigureAwait(false);
                if (profile.Ok) login = profile.Login;
            }
            var (ownId, _) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
            var isOwn = !string.IsNullOrWhiteSpace(ownId) && string.Equals(ownId, broadcasterId, StringComparison.Ordinal);
            return (true, clip, broadcasterId, login, isOwn, null);
        }
        catch (Exception ex)
        {
            return (false, null, null, null, false, ex.Message);
        }
    }

    public async Task<(bool Ok, bool Live, DateTimeOffset? StartedAt, string? Error)> GetStreamStatusAsync(CancellationToken cancellationToken = default)
    {
        var (broadcasterId, bErr) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(broadcasterId)) return (false, false, null, bErr ?? "BROADCASTER_ID_NOT_FOUND");

        try
        {
            using var response = await SendHelixWithRetryAsync(
                () => new HttpRequestMessage(HttpMethod.Get, $"https://api.twitch.tv/helix/streams?user_id={Uri.EscapeDataString(broadcasterId)}"),
                cancellationToken).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
                return (false, false, null, await ReadHelixErrorAsync(response).ConfigureAwait(false));

            using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false));
            // No entry means the channel is offline
            if (!document.RootElement.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Array || data.GetArrayLength() == 0)
                return (true, false, null, null);
            var stream = data[0];
            var isLive = !stream.TryGetProperty("type", out var type) || string.Equals(type.GetString(), "live", StringComparison.OrdinalIgnoreCase);
            DateTimeOffset? startedAt = stream.TryGetProperty("started_at", out var started) && DateTimeOffset.TryParse(started.GetString(), out var at) ? at : null;
            return (true, isLive, startedAt, null);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return (false, false, null, ex.Message);
        }
    }

    public async Task<(bool Ok, bool WasMod, string? TargetUser, string? Error)> SmartModTimeoutAsync(
        string targetUsernameOrId,
        int durationSeconds,
        string? reason = null,
        CancellationToken cancellationToken = default)
    {
        var cleanTarget = CleanUsername(targetUsernameOrId);
        if (string.IsNullOrWhiteSpace(cleanTarget))
            return (false, false, null, "EMPTY_TARGET_USERNAME");

        var (broadcasterId, bErr) = await GetBroadcasterIdAsync(cancellationToken).ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(broadcasterId))
            return (false, false, cleanTarget, bErr ?? "BROADCASTER_ID_NOT_FOUND");

        var (targetResolved, targetUserId, resolvedLogin, targetErr) = await ResolveTargetUserAsync(cleanTarget, cancellationToken).ConfigureAwait(false);
        if (!targetResolved || string.IsNullOrWhiteSpace(targetUserId))
            return (false, false, cleanTarget, targetErr ?? "USER_NOT_FOUND");

        var targetLogin = resolvedLogin ?? cleanTarget;

        if (string.Equals(targetUserId, broadcasterId, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(targetLogin, _channel, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(cleanTarget, _channel, StringComparison.OrdinalIgnoreCase))
        {
            return (false, false, targetLogin, "CANNOT_TIMEOUT_BROADCASTER");
        }

        var duration = Math.Clamp(durationSeconds, 1, 1209600);
        var timeoutReason = string.IsNullOrWhiteSpace(reason)
            ? "Timed out via Streamer Hub"
            : reason.Trim();

        // Check if user is known as a Lead Mod or standard Mod from recent chat messages or badge cache
        var isLeadMod = false;
        if (_chatterRoles.TryGetValue(targetLogin, out var cachedRole) ||
            _chatterRoles.TryGetValue(targetUserId, out cachedRole))
        {
            isLeadMod = cachedRole.IsLeadMod;
        }
        // Lead mods who have not chatted since the app started are known from earlier streams
        if (!isLeadMod) isLeadMod = _knownLeadMods.Contains(targetUserId, targetLogin);

        var (checkOk, isMod, _) = await CheckIsModeratorAsync(targetUserId, cancellationToken).ConfigureAwait(false);
        var targetIsMod = (checkOk && isMod) || isLeadMod;

        if (!targetIsMod)
        {
            // First try a direct timeout
            var (directOk, directErr) = await TimeoutUserDirectAsync(targetUserId, duration, timeoutReason, targetLogin, cancellationToken).ConfigureAwait(false);
            if (directOk) return (true, false, targetLogin, null);
            if (directErr == null || !directErr.Contains("moderator", StringComparison.OrdinalIgnoreCase))
            {
                return (false, false, targetLogin, directErr);
            }
            // Direct timeout confirmed they are indeed a moderator on Twitch
            targetIsMod = true;
        }

        // Target is a moderator: Unmod -> wait for edge propagation -> Timeout -> Enqueue Remod
        var (unmodOk, unmodErr) = await UnmodUserAsync(targetUserId, cancellationToken).ConfigureAwait(false);
        if (!unmodOk)
        {
            if (unmodErr == null || !unmodErr.Contains("not a moderator", StringComparison.OrdinalIgnoreCase))
            {
                return (false, true, targetLogin, $"FAILED_TO_UNMOD_FOR_TIMEOUT: {unmodErr}");
            }
        }

        // Unmod propagation loop: Twitch distributed clusters can take 1-4 seconds to propagate the unmod
        bool timeoutOk = false;
        string? timeoutErr = null;
        var propagationDelays = new[] { 1000, 1200, 1500, 2000 };
        for (var attempt = 0; attempt < propagationDelays.Length; attempt++)
        {
            try
            {
                await Task.Delay(propagationDelays[attempt], cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                break;
            }

            (timeoutOk, timeoutErr) = await TimeoutUserDirectAsync(targetUserId, duration, timeoutReason, targetLogin, cancellationToken).ConfigureAwait(false);
            if (timeoutOk) break;

            // If the error is not about being a moderator, do not keep retrying propagation
            if (timeoutErr == null || !timeoutErr.Contains("moderator", StringComparison.OrdinalIgnoreCase))
            {
                break;
            }
        }

        if (!timeoutOk)
        {
            // Rollback: try to restore mod status immediately so user is not left unmodded
            var (rollbackOk, _) = await ModUserAsync(targetUserId, CancellationToken.None).ConfigureAwait(false);
            if (!rollbackOk)
            {
                // If immediate rollback failed, enqueue to persistent manager so background retry loop handles it
                EnsureRemodTimerStarted();
                _remodManager.Enqueue(broadcasterId, targetUserId, targetLogin, DateTime.UtcNow.AddSeconds(2), wasLeadMod: isLeadMod);
            }
            return (false, true, targetLogin, $"FAILED_TO_TIMEOUT_MOD: {timeoutErr}");
        }

        // Enqueue remod with a 2-second safety buffer beyond duration to allow Twitch ban table to clear
        EnsureRemodTimerStarted();
        _remodManager.Enqueue(broadcasterId, targetUserId, targetLogin, DateTime.UtcNow.AddSeconds(duration).AddSeconds(2), wasLeadMod: isLeadMod);

        return (true, true, targetLogin, null);
    }

    private static async Task<string> ReadHelixErrorAsync(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
        return $"HTTP {(int)response.StatusCode} {response.ReasonPhrase}: {body.Replace('\n', ' ').Replace('\r', ' ').Trim()}";
    }

    private void AddHelixHeaders(HttpRequestMessage request)
    {
        request.Headers.TryAddWithoutValidation("Client-Id", TwitchConstants.ClientId);
        request.Headers.TryAddWithoutValidation("Authorization", $"Bearer {_accessToken}");
    }

    private void SetState(TwitchState state)
    {
        if (_state == state) return;
        _state = state;
        StateChanged?.Invoke(state);
    }

    private async Task LoopAsync()
    {
        var delay = TimeSpan.FromSeconds(1);
        while (!_cts.IsCancellationRequested)
        {
            try
            {
                SetState(_state == TwitchState.Connected ? TwitchState.Reconnecting : TwitchState.Connecting);
                var tcp = new TcpClient { NoDelay = true };
                await tcp.ConnectAsync(TwitchConstants.IrcHost, TwitchConstants.IrcPort, _cts.Token).ConfigureAwait(false);
                var ssl = new SslStream(tcp.GetStream(), false);
                await ssl.AuthenticateAsClientAsync(
                        new SslClientAuthenticationOptions { TargetHost = TwitchConstants.IrcHost },
                        _cts.Token)
                    .ConfigureAwait(false);
                var reader = new StreamReader(ssl, Encoding.UTF8);
                var writer = new StreamWriter(ssl, new UTF8Encoding(false)) { NewLine = "\r\n", AutoFlush = true };
                _tcp = tcp;
                _reader = reader;
                _writer = writer;
                await SendAsync("CAP REQ :twitch.tv/membership twitch.tv/tags twitch.tv/commands").ConfigureAwait(false);
                await SendAsync($"PASS oauth:{_accessToken}").ConfigureAwait(false);
                await SendAsync($"NICK {_login}").ConfigureAwait(false);
                await SendAsync($"JOIN #{_channel}").ConfigureAwait(false);
                SetState(TwitchState.Connected);
                delay = TimeSpan.FromSeconds(1);
                Interlocked.Exchange(ref _lastLineAt, Environment.TickCount64);
                using var connection = CancellationTokenSource.CreateLinkedTokenSource(_cts.Token);
                var watchdog = WatchForSilenceAsync(tcp, connection.Token);
                try
                {
                    string? line;
                    while (!_cts.IsCancellationRequested && (line = await reader.ReadLineAsync().ConfigureAwait(false)) is not null)
                    {
                        Interlocked.Exchange(ref _lastLineAt, Environment.TickCount64);
                        try
                        {
                            ProcessLine(line);
                        }
                        catch
                        {
                        }
                    }
                }
                finally
                {
                    connection.Cancel();
                    try { tcp.Dispose(); } catch { }
                    try { await watchdog.ConfigureAwait(false); } catch { }
                }

                // Twitch closed the connection. After a refused login, reconnect only with a fresh token, so an
                // expired one does not loop forever
                if (_state == TwitchState.AuthFailed && !_cts.IsCancellationRequested)
                {
                    string? fresh = null;
                    try { fresh = TokenRefreshRequested is null ? null : await TokenRefreshRequested().ConfigureAwait(false); } catch { }
                    if (string.IsNullOrWhiteSpace(fresh)) break;
                    _accessToken = fresh;
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                if (_state == TwitchState.AuthFailed) break;
                SetState(TwitchState.Reconnecting);
                Info?.Invoke(new TwitchInfo("connect-failed", Truncate(ex.Message)));
                try
                {
                    await Task.Delay(delay, _cts.Token).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                delay = delay.TotalSeconds >= 60
                    ? TimeSpan.FromSeconds(60)
                    : TimeSpan.FromSeconds(Math.Min(delay.TotalSeconds * 2, 60));
            }
        }
        SetState(TwitchState.Stopped);
    }

    /// <summary>When the last line arrived (Environment.TickCount64). Twitch sends a PING about every five minutes.</summary>
    private long _lastLineAt;

    /// <summary>After this long without a line, the app sends its own PING.</summary>
    private static readonly TimeSpan ChatQuietBeforePing = TimeSpan.FromSeconds(90);
    /// <summary>Twitch answers a PING within seconds; no line at all this long after one means the connection is dead.</summary>
    private static readonly TimeSpan ChatPingAnswerLimit = TimeSpan.FromSeconds(30);

    /// <summary>
    /// A chat connection can die without closing (sleep, Wi-Fi or network change, router): reading then waits
    /// forever while the app shows Connected, and chat, commands and the chat overlay all go silent. This pings
    /// Twitch when chat has been quiet and closes the connection when no answer comes, so the loop reconnects.
    /// </summary>
    private async Task WatchForSilenceAsync(TcpClient tcp, CancellationToken ct)
    {
        long pingSentAt = 0;
        try
        {
            while (!ct.IsCancellationRequested)
            {
                await Task.Delay(TimeSpan.FromSeconds(10), ct).ConfigureAwait(false);
                var now = Environment.TickCount64;
                var last = Interlocked.Read(ref _lastLineAt);
                if (pingSentAt != 0 && last >= pingSentAt)
                {
                    pingSentAt = 0; // answered
                }
                if (pingSentAt == 0)
                {
                    if (now - last >= ChatQuietBeforePing.TotalMilliseconds)
                    {
                        pingSentAt = now;
                        await SendAsync("PING :streamerhub").ConfigureAwait(false);
                    }
                }
                else if (now - pingSentAt >= ChatPingAnswerLimit.TotalMilliseconds)
                {
                    Info?.Invoke(new TwitchInfo("chat-stalled", null));
                    try { tcp.Close(); } catch { }
                    return;
                }
            }
        }
        catch (OperationCanceledException)
        {
        }
    }

    private void ProcessLine(string line)
    {
        if (line.StartsWith("PING", StringComparison.Ordinal))
        {
            var token = line.Length > 5 ? line[5..].Trim() : "tmi.twitch.tv";
            _ = SendAsync("PONG :" + token);
            return;
        }
        if (line.Contains("Login authentication failed", StringComparison.Ordinal))
        {
            Info?.Invoke(new TwitchInfo("auth-failed", null));
            SetState(TwitchState.AuthFailed);
            return;
        }
        if (line.Contains($" JOIN #{_channel}", StringComparison.Ordinal))
        {
            if (!_sawJoin)
            {
                _sawJoin = true;
                Info?.Invoke(new TwitchInfo("chat-joined", _channel));
            }
            return;
        }
        if (line.Contains(" NOTICE ", StringComparison.Ordinal))
        {
            var colon = line.LastIndexOf(':');
            Info?.Invoke(new TwitchInfo("notice", colon >= 0 ? line[(colon + 1)..] : line));
            return;
        }
        if (line.Contains(" CLEARMSG ", StringComparison.Ordinal) || line.Contains(" CLEARCHAT ", StringComparison.Ordinal))
        {
            if (TwitchClearParser.TryParse(line, out var clear))
            {
                ChatCleared?.Invoke(clear);
            }
            return;
        }
        if (line.Contains(" USERNOTICE ", StringComparison.Ordinal))
        {
            if (TwitchUsernoticeParser.TryParseRaid(line, out var raid))
            {
                RaidReceived?.Invoke(raid);
                return;
            }
            if (TwitchUsernoticeParser.TryParseWatchStreak(line, out var watchStreak))
            {
                WatchStreakReceived?.Invoke(watchStreak);
                return;
            }
            if (TwitchUsernoticeParser.TryParseGift(line, out var gift))
            {
                GiftReceived?.Invoke(gift);
                return;
            }
            if (TwitchUsernoticeParser.TryParseSub(line, out var sub))
            {
                SubReceived?.Invoke(sub);
                return;
            }
            return;
        }
        if (line.Contains(" PRIVMSG ", StringComparison.Ordinal))
        {
            if (!_sawMessage)
            {
                _sawMessage = true;
                Info?.Invoke(new TwitchInfo("messages-flowing", null));
            }
            if (TwitchUsernoticeParser.TryParseCheer(line, out var cheer))
            {
                CheerReceived?.Invoke(cheer);
            }
            HandlePrivmsg(line);
        }
    }

    private void HandlePrivmsg(string line)
    {
        if (TwitchPrivmsgParser.TryParse(line, DateTime.UtcNow, out var message))
        {
            if (!string.IsNullOrWhiteSpace(message.UserLogin))
            {
                _chatterRoles[message.UserLogin] = (message.IsMod, message.IsLeadMod);
            }
            if (!string.IsNullOrWhiteSpace(message.UserId))
            {
                _chatterRoles[message.UserId] = (message.IsMod, message.IsLeadMod);
                var login = message.UserLogin ?? message.Username.ToLowerInvariant();
                var displayName = message.DisplayName ?? message.Username;
                RememberChatter(message.UserId, login, displayName);
            }
            // Badges are the only way to learn who is a lead mod; a mod badge without Lead means they are not one now
            if (message.IsLeadMod || message.IsMod)
            {
                _knownLeadMods.Set(message.UserId, message.UserLogin, message.IsLeadMod);
            }

            ChatMessageReceived?.Invoke(message);
        }
    }

    private async Task<bool> SendAsync(string text)
    {
        var writer = _writer;
        if (writer is null || _cts.IsCancellationRequested) return false;
        try
        {
            await writer.WriteLineAsync(text).ConfigureAwait(false);
            return true;
        }
        catch
        {
            return false;
        }
    }

    private static string Truncate(string value)
    {
        value = value.Replace('\n', ' ').Replace('\r', ' ').Trim();
        return value.Length <= 160 ? value : value[..160];
    }

    public async ValueTask DisposeAsync()
    {
        _cts.Cancel();
        try
        {
            _tcp?.Close();
        }
        catch
        {
        }
        if (_loop is not null)
        {
            try
            {
                await _loop.ConfigureAwait(false);
            }
            catch
            {
            }
        }
        _remodTimer?.Dispose();
        _remodTimer = null;
        _cts.Dispose();
    }
}

public static class TwitchPrivmsgParser
{
    public static bool TryParse(string line, DateTime timestamp, [NotNullWhen(true)] out ChatMessage? message)
    {
        message = null;
        var idx = line.IndexOf(" PRIVMSG ", StringComparison.Ordinal);
        if (idx < 0) return false;
        var prefix = line[..idx];
        var rest = line[(idx + 9)..];
        var colon = rest.IndexOf(':');
        if (colon < 0) return false;
        var messageText = rest[(colon + 1)..];

        string tagsPart = string.Empty;
        string sourcePart = prefix;

        if (prefix.StartsWith('@'))
        {
            var spaceIdx = prefix.IndexOf(' ');
            if (spaceIdx > 0)
            {
                tagsPart = prefix[1..spaceIdx];
                sourcePart = prefix[(spaceIdx + 1)..].TrimStart();
            }
            else
            {
                tagsPart = prefix[1..];
                sourcePart = string.Empty;
            }
        }

        var sender = "unknown";
        var rawSource = sourcePart.Trim();
        if (rawSource.StartsWith(':'))
        {
            rawSource = rawSource[1..];
        }
        var bang = rawSource.IndexOf('!');
        if (bang >= 0)
        {
            sender = rawSource[..bang].Trim();
        }
        else if (!string.IsNullOrWhiteSpace(rawSource))
        {
            sender = rawSource.Trim();
        }

        if (string.IsNullOrWhiteSpace(sender))
        {
            sender = "unknown";
        }

        string? userId = null;
        string? messageId = null;
        long? sentAtMs = null;
        string? roomId = null;
        string? sourceRoomId = null;
        string? displayName = null;
        string? color = null;
        string? customRewardId = null;
        IReadOnlyList<EmoteRange> emotes = Array.Empty<EmoteRange>();
        var isBroadcaster = false;
        var isMod = false;
        var isLeadMod = false;
        var isVip = false;
        var isSubscriber = false;

        if (!string.IsNullOrEmpty(tagsPart))
        {
            foreach (var tag in tagsPart.Split(';', StringSplitOptions.RemoveEmptyEntries))
            {
                var eq = tag.IndexOf('=');
                if (eq < 0) continue;
                var key = tag[..eq];
                var val = tag[(eq + 1)..];

                if (string.Equals(key, "user-id", StringComparison.OrdinalIgnoreCase))
                {
                    userId = val;
                }
                else if (string.Equals(key, "id", StringComparison.OrdinalIgnoreCase))
                {
                    messageId = val;
                }
                else if (string.Equals(key, "display-name", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(val))
                {
                    displayName = val.Trim();
                }
                else if (string.Equals(key, "color", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(val))
                {
                    color = val.Trim();
                }
                else if (string.Equals(key, "tmi-sent-ts", StringComparison.OrdinalIgnoreCase) && long.TryParse(val, out var sentMs))
                {
                    sentAtMs = sentMs;
                }
                else if (string.Equals(key, "room-id", StringComparison.OrdinalIgnoreCase))
                {
                    roomId = val;
                }
                else if (string.Equals(key, "source-room-id", StringComparison.OrdinalIgnoreCase))
                {
                    sourceRoomId = val;
                }
                else if (string.Equals(key, "emotes", StringComparison.OrdinalIgnoreCase))
                {
                    emotes = ParseEmotes(val);
                }
                else if (string.Equals(key, "custom-reward-id", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(val))
                {
                    customRewardId = val.Trim();
                }
                else if (string.Equals(key, "mod", StringComparison.OrdinalIgnoreCase) && val == "1")
                {
                    isMod = true;
                }
                else if (string.Equals(key, "user-type", StringComparison.OrdinalIgnoreCase) && string.Equals(val, "mod", StringComparison.OrdinalIgnoreCase))
                {
                    isMod = true;
                }
                else if (string.Equals(key, "badges", StringComparison.OrdinalIgnoreCase) || string.Equals(key, "badge-info", StringComparison.OrdinalIgnoreCase))
                {
                    foreach (var badge in val.Split(','))
                    {
                        var slash = badge.IndexOf('/');
                        var badgeName = slash >= 0 ? badge[..slash].Trim() : badge.Trim();
                        if (string.IsNullOrEmpty(badgeName)) continue;

                        switch (badgeName.ToLowerInvariant())
                        {
                            case "broadcaster":
                                isBroadcaster = true;
                                break;
                            case "lead_moderator":
                            case "lead-moderator":
                                isLeadMod = true;
                                isMod = true;
                                break;
                            case "moderator":
                                isMod = true;
                                break;
                            case "vip":
                                isVip = true;
                                break;
                            case "subscriber":
                            case "founder":
                                isSubscriber = true;
                                break;
                        }
                    }
                }
            }
        }

        var effectiveUsername = !string.IsNullOrWhiteSpace(displayName) ? displayName : sender;
        var cleanSender = !string.IsNullOrWhiteSpace(sender) && !string.Equals(sender, "unknown", StringComparison.OrdinalIgnoreCase)
            ? sender.ToLowerInvariant()
            : null;

        if (cleanSender != null && !IsValidLogin(cleanSender))
        {
            cleanSender = null;
        }

        message = new ChatMessage
        {
            Id = !string.IsNullOrWhiteSpace(messageId) ? messageId : Guid.NewGuid().ToString(),
            Username = effectiveUsername,
            DisplayName = !string.IsNullOrWhiteSpace(displayName) ? displayName : effectiveUsername,
            UserLogin = cleanSender,
            UserId = string.IsNullOrWhiteSpace(userId) ? null : userId,
            IsBroadcaster = isBroadcaster,
            IsMod = isMod,
            IsLeadMod = isLeadMod,
            IsVip = isVip,
            IsSubscriber = isSubscriber,
            Message = messageText,
            Timestamp = timestamp.ToString("O"),
            SentAtMs = sentAtMs,
            RoomId = string.IsNullOrWhiteSpace(roomId) ? null : roomId,
            SourceRoomId = string.IsNullOrWhiteSpace(sourceRoomId) ? null : sourceRoomId,
            IsSharedChat = !string.IsNullOrWhiteSpace(roomId)
                && !string.IsNullOrWhiteSpace(sourceRoomId)
                && !string.Equals(roomId, sourceRoomId, StringComparison.Ordinal),
            Emotes = emotes,
            Color = color,
            CustomRewardId = customRewardId,
        };
        return true;
    }

    private static bool IsValidLogin(string login)
    {
        if (login.Length is < 1 or > 25) return false;
        foreach (var ch in login)
        {
            if (!char.IsAsciiLetterOrDigit(ch) && ch != '_') return false;
        }
        return true;
    }

    internal static string NormalizeArabic(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return string.Empty;
        var sb = new System.Text.StringBuilder(text.Length);
        foreach (var ch in text.Trim())
        {
            if (ch is >= '\u064B' and <= '\u065F' or '\u0670' or '\u0640') continue;
            if (ch is 'أ' or 'إ' or 'آ' or 'ٱ') { sb.Append('ا'); continue; }
            if (ch is 'ة') { sb.Append('ه'); continue; }
            if (ch is 'ى') { sb.Append('ي'); continue; }
            sb.Append(char.ToLowerInvariant(ch));
        }
        return sb.ToString();
    }

    /// <summary>
    /// Parses the IRC <c>emotes</c> tag, formatted as
    /// <c>id:start-end,start-end/id2:start-end</c>.
    ///
    /// Offsets are code point indices into the message and are passed through
    /// unchanged; it is the renderer's job to slice by text element.
    /// </summary>
    internal static IReadOnlyList<EmoteRange> ParseEmotes(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return Array.Empty<EmoteRange>();

        var ranges = new List<EmoteRange>();
        foreach (var group in value.Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            var colon = group.IndexOf(':');
            if (colon <= 0 || colon == group.Length - 1) continue;

            var id = group[..colon].Trim();
            if (id.Length == 0) continue;

            foreach (var span in group[(colon + 1)..].Split(',', StringSplitOptions.RemoveEmptyEntries))
            {
                var dash = span.IndexOf('-');
                if (dash <= 0) continue;
                if (!int.TryParse(span[..dash], out var start)) continue;
                if (!int.TryParse(span[(dash + 1)..], out var end)) continue;
                if (start < 0 || end < start) continue;
                ranges.Add(new EmoteRange(id, start, end));
            }
        }

        ranges.Sort((a, b) => a.Start.CompareTo(b.Start));
        return ranges;
    }
}

public static class TwitchClearParser
{
    /// <summary>
    /// Parses the moderation commands Twitch sends on the same connection:
    /// CLEARMSG deletes a single message, CLEARCHAT times out or bans a user
    /// (or clears the whole room when it carries no target).
    /// </summary>
    public static bool TryParse(string line, [NotNullWhen(true)] out ChatClear? clear)
    {
        clear = null;
        if (string.IsNullOrEmpty(line)) return false;

        var isClearMsg = line.Contains(" CLEARMSG ", StringComparison.Ordinal);
        var isClearChat = line.Contains(" CLEARCHAT ", StringComparison.Ordinal);
        if (!isClearMsg && !isClearChat) return false;

        var tags = ParseTags(line);

        if (isClearMsg)
        {
            // target-msg-id names the single message that was deleted.
            if (!tags.TryGetValue("target-msg-id", out var messageId) || string.IsNullOrWhiteSpace(messageId)) return false;
            clear = new ChatClear(ChatClearScope.Message, messageId.Trim());
            return true;
        }

        if (tags.TryGetValue("target-user-id", out var userId) && !string.IsNullOrWhiteSpace(userId))
        {
            clear = new ChatClear(ChatClearScope.User, userId.Trim());
            return true;
        }

        var lastColon = line.LastIndexOf(':');
        if (lastColon > 0)
        {
            var trailing = line[(lastColon + 1)..].Trim();
            if (!string.IsNullOrEmpty(trailing) && !trailing.StartsWith("tmi.twitch.tv", StringComparison.OrdinalIgnoreCase))
            {
                clear = new ChatClear(ChatClearScope.User, trailing);
                return true;
            }
        }

        // A CLEARCHAT with no target clears the entire room.
        clear = new ChatClear(ChatClearScope.All, null);
        return true;
    }

    private static Dictionary<string, string> ParseTags(string line)
    {
        var tags = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (!line.StartsWith('@')) return tags;

        var space = line.IndexOf(' ');
        if (space <= 1) return tags;

        foreach (var tag in line[1..space].Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var eq = tag.IndexOf('=');
            if (eq <= 0) continue;
            tags[tag[..eq]] = tag[(eq + 1)..];
        }
        return tags;
    }
}

public static class TwitchUsernoticeParser
{
    public static bool TryParseRaid(string line, [NotNullWhen(true)] out TwitchRaidEvent? raid)
    {
        raid = null;
        if (string.IsNullOrEmpty(line)) return false;
        if (!line.Contains(" USERNOTICE ", StringComparison.Ordinal)) return false;

        var tags = ParseTags(line);
        if (!tags.TryGetValue("msg-id", out var msgId) || !string.Equals(msgId, "raid", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        tags.TryGetValue("user-id", out var userId);
        tags.TryGetValue("msg-param-login", out var login);
        if (string.IsNullOrWhiteSpace(login))
        {
            tags.TryGetValue("login", out login);
        }
        tags.TryGetValue("msg-param-displayName", out var displayName);
        if (string.IsNullOrWhiteSpace(displayName))
        {
            tags.TryGetValue("display-name", out displayName);
        }
        if (string.IsNullOrWhiteSpace(displayName))
        {
            displayName = login ?? "Raider";
        }
        if (string.IsNullOrWhiteSpace(login))
        {
            login = displayName.ToLowerInvariant();
        }

        var viewers = 0;
        if (tags.TryGetValue("msg-param-viewerCount", out var viewerStr) && int.TryParse(viewerStr, out var vCount))
        {
            viewers = vCount;
        }

        raid = new TwitchRaidEvent(userId ?? string.Empty, displayName, login, viewers);
        return true;
    }

    public static bool TryParseWatchStreak(string line, [NotNullWhen(true)] out TwitchWatchStreakEvent? watchStreak)
    {
        watchStreak = null;
        if (string.IsNullOrEmpty(line)) return false;
        if (!line.Contains(" USERNOTICE ", StringComparison.Ordinal)) return false;

        var tags = ParseTags(line);
        if (!tags.TryGetValue("msg-id", out var msgId))
        {
            return false;
        }

        var isWatchStreak = string.Equals(msgId, "watch-streak", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(msgId, "streak", StringComparison.OrdinalIgnoreCase);

        if (!isWatchStreak && string.Equals(msgId, "viewermilestone", StringComparison.OrdinalIgnoreCase))
        {
            if (tags.TryGetValue("msg-param-category", out var category) &&
                string.Equals(category, "watch-streak", StringComparison.OrdinalIgnoreCase))
            {
                isWatchStreak = true;
            }
        }

        if (!isWatchStreak) return false;

        tags.TryGetValue("user-id", out var userId);
        tags.TryGetValue("msg-param-login", out var login);
        if (string.IsNullOrWhiteSpace(login)) tags.TryGetValue("login", out login);
        tags.TryGetValue("msg-param-displayName", out var displayName);
        if (string.IsNullOrWhiteSpace(displayName)) tags.TryGetValue("display-name", out displayName);

        if (string.IsNullOrWhiteSpace(displayName)) displayName = login ?? "Viewer";
        if (string.IsNullOrWhiteSpace(login)) login = displayName.ToLowerInvariant();

        var streak = 1;
        if (tags.TryGetValue("msg-param-value", out var valStr) && int.TryParse(valStr, out var val))
        {
            streak = Math.Max(1, val);
        }
        else if (tags.TryGetValue("msg-param-streak", out var sStr) && int.TryParse(sStr, out var sVal))
        {
            streak = Math.Max(1, sVal);
        }

        string? message = null;
        var usernoticeIdx = line.IndexOf(" USERNOTICE ", StringComparison.Ordinal);
        if (usernoticeIdx >= 0)
        {
            var colonAfter = line.IndexOf(':', usernoticeIdx);
            if (colonAfter >= 0 && colonAfter + 1 < line.Length)
            {
                var text = line[(colonAfter + 1)..].Trim();
                if (!string.IsNullOrEmpty(text)) message = text;
            }
        }

        watchStreak = new TwitchWatchStreakEvent(userId ?? string.Empty, displayName, login, streak, message);
        return true;
    }

    /// <summary>
    /// Gifted subs: "subgift" (one) and "submysterygift" (a bundle; its per-recipient "subgift" notices carry the
    /// same community-gift id and are skipped so a bundle shows once). Anonymous gifts come as anon* msg-ids.
    /// </summary>
    public static bool TryParseGift(string line, [NotNullWhen(true)] out TwitchGiftEvent? gift)
    {
        gift = null;
        if (string.IsNullOrEmpty(line) || !line.Contains(" USERNOTICE ", StringComparison.Ordinal)) return false;

        var tags = ParseTags(line);
        if (!tags.TryGetValue("msg-id", out var msgId)) return false;

        var isMystery = msgId.Equals("submysterygift", StringComparison.OrdinalIgnoreCase) || msgId.Equals("anonsubmysterygift", StringComparison.OrdinalIgnoreCase);
        var isSingle = msgId.Equals("subgift", StringComparison.OrdinalIgnoreCase) || msgId.Equals("anonsubgift", StringComparison.OrdinalIgnoreCase);
        if (!isMystery && !isSingle) return false;

        // A single gift that belongs to a bundle was already announced by the bundle notice
        if (isSingle && tags.TryGetValue("msg-param-community-gift-id", out var communityId) && !string.IsNullOrWhiteSpace(communityId)) return false;

        var anonymous = msgId.StartsWith("anon", StringComparison.OrdinalIgnoreCase);
        tags.TryGetValue("display-name", out var displayName);
        tags.TryGetValue("login", out var login);
        displayName = Unescape(displayName);
        if (string.IsNullOrWhiteSpace(displayName)) displayName = login ?? "Anonymous";
        if (string.IsNullOrWhiteSpace(login)) login = displayName.ToLowerInvariant();
        if (anonymous || login.Equals("ananonymousgifter", StringComparison.OrdinalIgnoreCase))
        {
            anonymous = true;
            displayName = "Anonymous";
        }

        var count = 1;
        if (isMystery && tags.TryGetValue("msg-param-mass-gift-count", out var countText) && int.TryParse(countText, out var mass)) count = Math.Max(1, mass);

        var tier = tags.TryGetValue("msg-param-sub-plan", out var plan) && !string.IsNullOrWhiteSpace(plan) ? plan : "1000";
        string? recipient = null;
        if (isSingle && tags.TryGetValue("msg-param-recipient-display-name", out var recipientName)) recipient = Unescape(recipientName);

        var total = 0;
        if (tags.TryGetValue("msg-param-sender-count", out var totalText) && int.TryParse(totalText, out var parsedTotal)) total = Math.Max(0, parsedTotal);

        tags.TryGetValue("id", out var id);
        if (string.IsNullOrWhiteSpace(id)) id = Guid.NewGuid().ToString("N");

        gift = new TwitchGiftEvent(id, displayName, login, anonymous, count, tier, recipient, total, DateTime.UtcNow.ToString("o"),
            !anonymous && tags.TryGetValue("user-id", out var gifterId) && !string.IsNullOrWhiteSpace(gifterId) ? gifterId : null);
        return true;
    }

    /// <summary>A new sub ("sub") or a shared resub ("resub"). Gifts and upgrades are not counted here.</summary>
    public static bool TryParseSub(string line, [NotNullWhen(true)] out TwitchSubEvent? sub)
    {
        sub = null;
        if (string.IsNullOrEmpty(line) || !line.Contains(" USERNOTICE ", StringComparison.Ordinal)) return false;
        var tags = ParseTags(line);
        if (!tags.TryGetValue("msg-id", out var msgId)) return false;
        var isResub = msgId.Equals("resub", StringComparison.OrdinalIgnoreCase);
        if (!isResub && !msgId.Equals("sub", StringComparison.OrdinalIgnoreCase)) return false;

        tags.TryGetValue("display-name", out var displayName);
        tags.TryGetValue("login", out var login);
        displayName = Unescape(displayName);
        if (string.IsNullOrWhiteSpace(displayName)) displayName = login ?? "Viewer";
        if (string.IsNullOrWhiteSpace(login)) login = displayName.ToLowerInvariant();

        var plan = tags.TryGetValue("msg-param-sub-plan", out var p) && !string.IsNullOrWhiteSpace(p) ? p : "1000";
        var isPrime = plan.Equals("Prime", StringComparison.OrdinalIgnoreCase);
        var months = 1;
        if (tags.TryGetValue("msg-param-cumulative-months", out var m) && int.TryParse(m, out var parsed)) months = Math.Max(1, parsed);
        if (!isResub) months = 1;

        tags.TryGetValue("id", out var id);
        if (string.IsNullOrWhiteSpace(id)) id = Guid.NewGuid().ToString("N");
        sub = new TwitchSubEvent(id, displayName, login, plan, isPrime, months, DateTime.UtcNow.ToString("o"));
        return true;
    }

    /// <summary>A chat message that carries bits (the "bits" tag). Anonymous cheers come from "ananonymouscheerer".</summary>
    public static bool TryParseCheer(string line, [NotNullWhen(true)] out TwitchCheerEvent? cheer)
    {
        cheer = null;
        if (string.IsNullOrEmpty(line) || !line.StartsWith('@') || !line.Contains(" PRIVMSG ", StringComparison.Ordinal)) return false;
        var tags = ParseTags(line);
        if (!tags.TryGetValue("bits", out var bitsText) || !int.TryParse(bitsText, out var bits) || bits <= 0) return false;

        tags.TryGetValue("display-name", out var displayName);
        displayName = Unescape(displayName);
        string? login = null;
        // Tag values never hold a space, so the first " :" starts the ":login!login@..." prefix
        var prefix = line.IndexOf(" :", StringComparison.Ordinal);
        var bang = prefix >= 0 ? line.IndexOf('!', prefix + 2) : -1;
        if (bang > prefix + 2) login = line[(prefix + 2)..bang];
        if (string.IsNullOrWhiteSpace(login)) login = (displayName ?? "viewer").ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(displayName)) displayName = login;
        var anonymous = login.Equals("ananonymouscheerer", StringComparison.OrdinalIgnoreCase);

        tags.TryGetValue("id", out var id);
        if (string.IsNullOrWhiteSpace(id)) id = Guid.NewGuid().ToString("N");
        cheer = new TwitchCheerEvent(id, anonymous ? "Anonymous" : displayName, login, anonymous, bits, DateTime.UtcNow.ToString("o"));
        return true;
    }

    /// <summary>IRCv3 tag values escape spaces and a few symbols.</summary>
    private static string? Unescape(string? value)
    {
        if (string.IsNullOrEmpty(value)) return value;
        return value.Replace("\\s", " ").Replace("\\:", ";").Replace("\\\\", "\\");
    }

    private static Dictionary<string, string> ParseTags(string line)
    {
        var tags = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (!line.StartsWith('@')) return tags;

        var space = line.IndexOf(' ');
        if (space <= 1) return tags;

        foreach (var tag in line[1..space].Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var eq = tag.IndexOf('=');
            if (eq <= 0) continue;
            tags[tag[..eq]] = tag[(eq + 1)..];
        }
        return tags;
    }
}
