namespace StreamerHub.Core.Twitch;

/// <summary>
/// "Steal VIP" with channel points: the viewer who redeems takes the VIP badge from another viewer. Twitch does not let
/// anyone be a moderator and a VIP at once, so a moderator (or lead moderator) who steals gives up the mod role for it.
/// The order is chosen so a failure part way leaves things as they were: the thief's mod role goes first, then the
/// target's VIP, then the thief gets VIP; a failed step puts back what the earlier steps took.
/// </summary>
public static class VipSteal
{
    public const string SameUser = "SAME_USER";
    public const string ThiefIsBroadcaster = "THIEF_IS_BROADCASTER";
    public const string TargetNotVip = "TARGET_NOT_VIP";
    public const string AlreadyVip = "ALREADY_VIP";

    /// <summary>Why the steal cannot start, or null when it can.</summary>
    public static string? Refusal(string thief, string target, string broadcaster, bool thiefIsVip, bool targetIsVip)
    {
        var t = Clean(thief);
        var v = Clean(target);
        if (t.Length == 0 || v.Length == 0) return "EMPTY_TARGET";
        if (t == v) return SameUser;
        var b = Clean(broadcaster);
        if (b.Length > 0 && t == b) return ThiefIsBroadcaster;
        if (b.Length > 0 && v == b) return TargetNotVip;
        if (!targetIsVip) return TargetNotVip;
        if (thiefIsVip) return AlreadyVip;
        return null;
    }

    public sealed record Outcome(bool Ok, string? Error, bool ThiefLostMod);

    public interface IActions
    {
        Task<(bool Ok, string? Error)> Unmod(string login);
        Task<(bool Ok, string? Error)> Mod(string login);
        Task<(bool Ok, string? Error)> Vip(string login);
        Task<(bool Ok, string? Error)> Unvip(string login);
    }

    /// <summary>Runs the swap once <see cref="Refusal"/> said yes.</summary>
    public static async Task<Outcome> RunAsync(string thief, string target, bool thiefIsMod, IActions twitch)
    {
        if (thiefIsMod)
        {
            var unmod = await twitch.Unmod(thief).ConfigureAwait(false);
            if (!unmod.Ok) return new Outcome(false, "UNMOD_FAILED: " + unmod.Error, false);
        }

        var unvip = await twitch.Unvip(target).ConfigureAwait(false);
        if (!unvip.Ok)
        {
            if (thiefIsMod) await twitch.Mod(thief).ConfigureAwait(false);
            return new Outcome(false, "UNVIP_FAILED: " + unvip.Error, false);
        }

        var vip = await twitch.Vip(thief).ConfigureAwait(false);
        if (!vip.Ok)
        {
            await twitch.Vip(target).ConfigureAwait(false);
            if (thiefIsMod) await twitch.Mod(thief).ConfigureAwait(false);
            return new Outcome(false, "VIP_FAILED: " + vip.Error, false);
        }

        return new Outcome(true, null, thiefIsMod);
    }

    private static string Clean(string? login) => (login ?? string.Empty).Trim().TrimStart('@').ToLowerInvariant();
}
