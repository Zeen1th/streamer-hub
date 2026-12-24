namespace StreamerHub.Core.Audio;

public enum MuteResult
{
    /// <summary>Muted now, or an earlier mute by the app was made longer.</summary>
    Muted,
    /// <summary>The streamer had it muted already: left alone, now and when the time is up.</summary>
    AlreadyMuted,
    /// <summary>Not muted: its state could not be read or changed.</summary>
    Failed,
}

/// <summary>
/// Mutes something for a while and only ever undoes its own mutes. What was muted before is never touched, a second mute
/// runs to the later end, and when the streamer unmutes something themselves it is theirs again.
/// </summary>
public sealed class TimedMutes : IDisposable
{
    private sealed class Hold { public long Until; }

    private static readonly TimeSpan Tick = TimeSpan.FromMilliseconds(500);
    private static readonly TimeSpan Retry = TimeSpan.FromSeconds(2);

    private readonly Func<string, Task<bool?>> _isMuted;
    private readonly Func<string, bool, Task<bool>> _setMuted;
    private readonly bool _watch;
    private readonly Action<string>? _log;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly Dictionary<string, Hold> _holds = new(StringComparer.Ordinal);
    private readonly CancellationTokenSource _stop = new();

    /// <param name="isMuted">The state now; null when it cannot be read.</param>
    /// <param name="watch">Look for the streamer unmuting by checking often. Not needed when <see cref="CheckAsync"/> is called on changes.</param>
    public TimedMutes(Func<string, Task<bool?>> isMuted, Func<string, bool, Task<bool>> setMuted, bool watch = false, Action<string>? log = null)
    {
        _isMuted = isMuted;
        _setMuted = setMuted;
        _watch = watch;
        _log = log;
    }

    public async Task<MuteResult> MuteAsync(string key, int seconds)
    {
        var until = Environment.TickCount64 + Math.Clamp(seconds, 1, 3600) * 1000L;
        await _gate.WaitAsync().ConfigureAwait(false);
        try
        {
            if (_stop.IsCancellationRequested) return MuteResult.Failed;
            var muted = await _isMuted(key).ConfigureAwait(false);
            if (muted is null) return MuteResult.Failed;
            _holds.TryGetValue(key, out var hold);
            if (muted == true)
            {
                if (hold is null) return MuteResult.AlreadyMuted;
                hold.Until = Math.Max(hold.Until, until);
                return MuteResult.Muted;
            }
            // Held before asking: if the answer is lost the mute may still have happened, and then it must end
            var isNew = hold is null;
            hold ??= _holds[key] = new Hold();
            hold.Until = until;
            var ok = await _setMuted(key, true).ConfigureAwait(false);
            if (!ok && await _isMuted(key).ConfigureAwait(false) == false)
            {
                _holds.Remove(key);
                return MuteResult.Failed;
            }
            if (isNew) _ = Task.Run(() => RunAsync(key, hold));
            return ok ? MuteResult.Muted : MuteResult.Failed;
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>Its state may have changed: if the streamer unmuted it, the app no longer has anything to undo.</summary>
    public async Task CheckAsync(string key)
    {
        await _gate.WaitAsync().ConfigureAwait(false);
        try
        {
            // Asked again rather than trusted: the news may be older than the mute we hold now
            if (_holds.ContainsKey(key) && await _isMuted(key).ConfigureAwait(false) == false) _holds.Remove(key);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>Ends every mute of ours now.</summary>
    public async Task ReleaseAllAsync()
    {
        string[] keys;
        await _gate.WaitAsync().ConfigureAwait(false);
        try { keys = _holds.Keys.ToArray(); }
        finally { _gate.Release(); }
        foreach (var key in keys) await ReleaseAsync(key, null).ConfigureAwait(false);
    }

    private async Task RunAsync(string key, Hold hold)
    {
        try
        {
            while (true)
            {
                var left = hold.Until - Environment.TickCount64;
                if (left > 0)
                {
                    await Task.Delay(TimeSpan.FromMilliseconds(Math.Min(left, Tick.TotalMilliseconds)), _stop.Token).ConfigureAwait(false);
                    if (_watch) await CheckAsync(key).ConfigureAwait(false);
                    if (!await HoldsAsync(key, hold).ConfigureAwait(false)) return;
                    continue;
                }
                if (await ReleaseAsync(key, hold).ConfigureAwait(false)) return;
                // OBS is closed or did not answer. It keeps the mute, so keep trying to end it
                await Task.Delay(Retry, _stop.Token).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException) { }
        catch (Exception ex)
        {
            _log?.Invoke($"Could not unmute '{key}': {ex.Message}");
        }
    }

    private async Task<bool> HoldsAsync(string key, Hold hold)
    {
        await _gate.WaitAsync().ConfigureAwait(false);
        try { return _holds.TryGetValue(key, out var now) && ReferenceEquals(now, hold); }
        finally { _gate.Release(); }
    }

    /// <summary>True when there is nothing left to undo. A given <paramref name="due"/> hold is only ended when its time is up.</summary>
    private async Task<bool> ReleaseAsync(string key, Hold? due)
    {
        await _gate.WaitAsync().ConfigureAwait(false);
        try
        {
            if (!_holds.TryGetValue(key, out var hold)) return true;
            if (due is not null)
            {
                if (!ReferenceEquals(hold, due)) return true;
                if (hold.Until > Environment.TickCount64) return false; // made longer meanwhile
            }
            var muted = await _isMuted(key).ConfigureAwait(false);
            if (muted is null) return false;
            if (muted == true && !await _setMuted(key, false).ConfigureAwait(false)) return false;
            _holds.Remove(key);
            if (muted == true) _log?.Invoke($"'{key}' unmuted, the time is up.");
            return true;
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>Stops the timers. Call <see cref="ReleaseAllAsync"/> first to end the mutes.</summary>
    public void Dispose() => _stop.Cancel();
}
