using System.Runtime.InteropServices;

namespace StreamerHub.Core.Audio;

[ComImport]
[Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
internal class MMDeviceEnumeratorComObject { }

[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IMMDeviceCollection
{
    [PreserveSig] int GetCount(out uint pcDevices);
    [PreserveSig] int Item(uint nDevice, out IMMDevice ppDevice);
}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IMMDeviceEnumerator
{
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection ppDevices);
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
    [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string pwstrId, out IMMDevice ppDevice);
    [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr pClient);
    [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr pClient);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IMMDevice
{
    [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    [PreserveSig] int OpenPropertyStore(int stgmAccess, out IntPtr ppProperties);
    [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
    [PreserveSig] int GetState(out int pdwState);
}

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IAudioEndpointVolume
{
    [PreserveSig] int RegisterControlChangeNotify(IntPtr pNotify);
    [PreserveSig] int UnregisterControlChangeNotify(IntPtr pNotify);
    [PreserveSig] int GetChannelCount(out uint pnChannelCount);
    [PreserveSig] int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
    [PreserveSig] int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
    [PreserveSig] int GetMasterVolumeLevel(out float pfLevelDB);
    [PreserveSig] int GetMasterVolumeLevelScalar(out float pfLevel);
    [PreserveSig] int SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);
    [PreserveSig] int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);
    [PreserveSig] int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
    [PreserveSig] int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
    [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
    [PreserveSig] int GetVolumeStepInfo(out uint pnStep, out uint pnStepCount);
    [PreserveSig] int VolumeStepUp(ref Guid pguidEventContext);
    [PreserveSig] int VolumeStepDown(ref Guid pguidEventContext);
    [PreserveSig] int QueryHardwareSupport(out uint pdwHardwareSupportMask);
    [PreserveSig] int GetVolumeRange(out float pflVolumeMindB, out float pflVolumeMaxdB, out float pflVolumeIncrementdB);
}

/// <summary>The PC's microphones. Tests use a fake, so they never touch the real ones.</summary>
public interface IMicEndpoints
{
    IReadOnlyList<string> ActiveIds();
    bool? IsMuted(string id);
    bool SetMuted(string id, bool muted);
}

/// <summary>
/// Mutes the Windows microphones for a while. Each one is checked first: a microphone the streamer had muted stays muted
/// after the time is up, only the ones muted here are turned on again.
/// </summary>
public sealed class WindowsMicController : IDisposable
{
    private readonly IMicEndpoints _mics;
    private readonly TimedMutes _mutes;
    private bool _disposed;

    private static readonly System.Text.RegularExpressions.Regex MicName = new(
        @"\b(mics?|micro|microphone|mikrofon|mikro)\b|مايك|ميكروفون|ميكرفون|مايكروفون",
        System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant);

    /// <summary>Is an OBS source with this name a microphone ("Mic/Aux", "My mic")? Then the Windows one may stand in for it when OBS cannot be reached.</summary>
    public static bool LooksLikeMicrophone(string sourceName) => MicName.IsMatch(sourceName);

    public event Action<string>? LogMessage;

    public WindowsMicController(IMicEndpoints? mics = null)
    {
        _mics = mics ?? new WindowsMicEndpoints();
        _mutes = new TimedMutes(id => Task.FromResult(_mics.IsMuted(id)), (id, muted) => Task.FromResult(_mics.SetMuted(id, muted)), watch: true);
    }

    public async Task<MuteResult> MuteForDurationAsync(int durationSeconds)
    {
        if (_disposed) return MuteResult.Failed;
        IReadOnlyList<string> ids;
        try { ids = _mics.ActiveIds(); }
        catch (Exception ex)
        {
            LogMessage?.Invoke($"Could not list the microphones: {ex.Message}");
            return MuteResult.Failed;
        }

        int muted = 0, already = 0;
        foreach (var id in ids)
        {
            switch (await _mutes.MuteAsync(id, durationSeconds).ConfigureAwait(false))
            {
                case MuteResult.Muted: muted++; break;
                case MuteResult.AlreadyMuted: already++; break;
            }
        }
        LogMessage?.Invoke($"Microphones: {muted} muted for {durationSeconds}s, {already} already muted and left alone, {ids.Count - muted - already} failed.");
        return muted > 0 ? MuteResult.Muted : already > 0 ? MuteResult.AlreadyMuted : MuteResult.Failed;
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        try { _mutes.ReleaseAllAsync().Wait(TimeSpan.FromSeconds(2)); } catch { }
        _mutes.Dispose();
    }
}

public sealed class WindowsMicEndpoints : IMicEndpoints
{
    private const int EDataFlowCapture = 1;       // eCapture
    private const int DeviceStateActive = 1;      // DEVICE_STATE_ACTIVE
    private const int ClsCtxAll = 23;             // 0x17
    private const int ClsCtxInprocServer = 1;

    private static Dictionary<string, IMMDevice> Active()
    {
        var found = new Dictionary<string, IMMDevice>(StringComparer.Ordinal);
        var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorComObject();

        // The default microphone of each role (console, multimedia, communications)
        for (var role = 0; role <= 2; role++)
        {
            try
            {
                if (enumerator.GetDefaultAudioEndpoint(EDataFlowCapture, role, out var dev) == 0) Add(dev);
            }
            catch
            {
                // no default device for this role
            }
        }

        // And every other active one, whichever the streamer uses
        if (enumerator.EnumAudioEndpoints(EDataFlowCapture, DeviceStateActive, out var all) == 0 && all != null && all.GetCount(out var count) == 0)
        {
            for (uint i = 0; i < count; i++)
            {
                if (all.Item(i, out var dev) == 0) Add(dev);
            }
        }
        return found;

        void Add(IMMDevice? dev)
        {
            if (dev != null && dev.GetId(out var id) == 0 && !string.IsNullOrEmpty(id)) found[id] = dev;
        }
    }

    public IReadOnlyList<string> ActiveIds() => Active().Keys.ToArray();

    public bool? IsMuted(string id)
    {
        try { return Volume(id) is { } volume && volume.GetMute(out var muted) >= 0 ? muted : null; }
        catch { return null; }
    }

    public bool SetMuted(string id, bool muted)
    {
        try
        {
            var ctx = Guid.NewGuid();
            return Volume(id) is { } volume && volume.SetMute(muted, ref ctx) >= 0;
        }
        catch { return false; }
    }

    private static IAudioEndpointVolume? Volume(string id)
    {
        if (!Active().TryGetValue(id, out var device)) return null;
        var iid = typeof(IAudioEndpointVolume).GUID;
        var hr = device.Activate(ref iid, ClsCtxAll, IntPtr.Zero, out var obj);
        if (hr != 0 || obj is not IAudioEndpointVolume)
        {
            device.Activate(ref iid, ClsCtxInprocServer, IntPtr.Zero, out obj);
        }
        return obj as IAudioEndpointVolume;
    }
}
