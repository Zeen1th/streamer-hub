using System.Runtime.InteropServices;
using Microsoft.Win32;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using StreamerHub.Core.Host;
using StreamerHub.Core.Overlay;
using StreamerHub.Core.Rpc;
using StreamerHub.Core.Storage;

namespace StreamerHub.Core;

internal static class Native
{
    internal const int SwRestore = 9;
    internal const int WmSetIcon = 0x0080;
    internal const int IconSmall = 0;
    internal const int IconBig = 1;

    [DllImport("user32.dll")]
    internal static extern bool ReleaseCapture();

    [DllImport("user32.dll")]
    internal static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    internal static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    internal static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    internal const int DwmwaUseImmersiveDarkMode = 20;
    internal const int DwmwaWindowCornerPreference = 33;
    internal const int DwmwaBorderColor = 34;
    internal const int DwmwaCaptionColor = 35;
    internal const int DwmwaSystemBackdropType = 38;
    internal const int DwmColorNone = unchecked((int)0xFFFFFFFE);
    internal const int DwmsbtMainWindow = 2; // Mica
    internal const int DwmsbtTransientWindow = 3; // Acrylic
    internal const int DwmsbtTabbedWindow = 4; // Mica Alt

    [StructLayout(LayoutKind.Sequential)]
    internal struct Margins
    {
        public int Left, Right, Top, Bottom;
    }

    [DllImport("dwmapi.dll")]
    internal static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    [DllImport("dwmapi.dll")]
    internal static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd, ref Margins margins);
}

internal sealed class TransparentResizeGrip : Control
{
    private const int WsExTransparent = 0x00000020;
    private readonly Action _beginResize;

    internal TransparentResizeGrip(Cursor cursor, Action beginResize)
    {
        Cursor = cursor;
        TabStop = false;
        _beginResize = beginResize;
        SetStyle(ControlStyles.Selectable, false);
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ExStyle |= WsExTransparent;
            return cp;
        }
    }

    protected override void OnPaintBackground(PaintEventArgs e)
    {
    }

    protected override void OnPaint(PaintEventArgs e)
    {
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        if (e.Button == MouseButtons.Left) _beginResize();
    }
}

public sealed class MainForm : Form
{
    private const int EdgeZone = 6;
    private const int WmNcHitTest = 0x84;
    private const int WmNcCalcSize = 0x0083;
    private const int WmNcActivate = 0x0086;
    private const int WmSetCursor = 0x0020;
    private const int WmGetMinMaxInfo = 0x0024;
    private const int WmNclButtonDown = 0x00A1;
    private const int WsThickFrame = 0x00040000;
    private const int HtCaption = 0x2;

    [StructLayout(LayoutKind.Sequential)]
    private struct MinMaxInfo
    {
        public Point Reserved;
        public Point MaxSize;
        public Point MaxPosition;
        public Point MinTrackSize;
        public Point MaxTrackSize;
    }
    private const int ZoneLeft = 1;
    private const int ZoneRight = 2;
    private const int ZoneTop = 4;
    private const int ZoneBottom = 8;

    private readonly WebView2 _webView = new();
    private readonly List<TransparentResizeGrip> _resizeGrips = [];
    private readonly NotifyIcon _trayIcon;
    private readonly ContextMenuStrip _trayMenu = new();
    private readonly CancellationTokenSource _shutdown = new();
    private SettingsStore? _settings;
    private HostController? _host;
    private ChatOverlayServer? _chatOverlayServer;
    private GlobalHotkeyManager? _hotkeys;
    private bool _lastMaximized;
    private bool _webViewRefreshPending;
    /// <summary>True when the window is drawn on a Windows 11 Mica backdrop and the web view is transparent.</summary>
    private bool _micaActive;
    /// <summary>
    /// Why the window is closing. Anything other than the user clicking the
    /// close button must terminate the process rather than hide to the tray.
    /// </summary>
    private CloseTrigger _closeTrigger = CloseTrigger.UserClosedWindow;
    private int _initialized;

    private static Icon? LoadAppIcon()
    {
        try
        {
            var iconPath = Path.Combine(AppContext.BaseDirectory, "streamer-hub-icon.ico");
            if (File.Exists(iconPath)) return new Icon(iconPath);
        }
        catch { }

        try
        {
            using var stream = typeof(MainForm).Assembly.GetManifestResourceStream("StreamerHub.Core.streamer-hub-icon.ico");
            if (stream != null) return new Icon(stream);
        }
        catch { }

        try
        {
            var exePath = Environment.ProcessPath ?? Application.ExecutablePath;
            if (!string.IsNullOrEmpty(exePath) && File.Exists(exePath))
            {
                var assoc = Icon.ExtractAssociatedIcon(exePath);
                if (assoc != null) return assoc;
            }
        }
        catch { }

        return SystemIcons.Application;
    }

    public MainForm()
    {
        Text = "Streamer Hub";
        var appIcon = LoadAppIcon();
        if (appIcon != null)
        {
            Icon = appIcon;
        }
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(1280, 800);
        MinimumSize = new Size(960, 640);
        BackColor = Color.FromArgb(0x0a, 0x0a, 0x0a);
        Padding = Padding.Empty;
        AllowDrop = true;
        DragEnter += HandleFileDragEnter;
        DragDrop += HandleFileDragDrop;
        _webView.DefaultBackgroundColor = Color.FromArgb(0x0a, 0x0a, 0x0a);
        _webView.Dock = DockStyle.Fill;
        Controls.Add(_webView);
        CreateResizeGrips();

        _trayIcon = new NotifyIcon
        {
            Icon = appIcon ?? SystemIcons.Application,
            Text = "Streamer Hub",
            Visible = true,
            ContextMenuStrip = _trayMenu,
        };
        _trayMenu.Items.Add("Open Streamer Hub", null, (_, _) => RestoreFromTray());
        _trayMenu.Items.Add(new ToolStripSeparator());
        _trayMenu.Items.Add("Exit", null, (_, _) => ExitFromTray());
        _trayIcon.DoubleClick += (_, _) => RestoreFromTray();

        if (Program.StartedWithWindows)
        {
            WindowState = FormWindowState.Minimized;
            ShowInTaskbar = false;
        }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        TryEnableMica();
        if (Icon != null)
        {
            try
            {
                Native.SendMessage(Handle, Native.WmSetIcon, (IntPtr)Native.IconSmall, Icon.Handle);
                Native.SendMessage(Handle, Native.WmSetIcon, (IntPtr)Native.IconBig, Icon.Handle);
            }
            catch { }
        }
    }

    /// <summary>
    /// Asks DWM for the Mica backdrop (Windows 11 22H2+) and extends the glass over the whole client area, so a
    /// transparent web page shows the tinted wallpaper behind it. Anywhere else this silently does nothing and
    /// the window keeps its solid background.
    /// </summary>
    private void TryEnableMica()
    {
        try
        {
            if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22621)) return;

            var dark = 1;
            Native.DwmSetWindowAttribute(Handle, Native.DwmwaUseImmersiveDarkMode, ref dark, sizeof(int));

            var backdrop = Native.DwmsbtMainWindow;
            if (Native.DwmSetWindowAttribute(Handle, Native.DwmwaSystemBackdropType, ref backdrop, sizeof(int)) != 0) return;

            // The glass frame would otherwise paint a light caption band and an accent border around the window
            var none = Native.DwmColorNone;
            Native.DwmSetWindowAttribute(Handle, Native.DwmwaCaptionColor, ref none, sizeof(int));
            Native.DwmSetWindowAttribute(Handle, Native.DwmwaBorderColor, ref none, sizeof(int));
            var round = 2; // DWMWCP_ROUND
            Native.DwmSetWindowAttribute(Handle, Native.DwmwaWindowCornerPreference, ref round, sizeof(int));

            var margins = new Native.Margins { Left = -1, Right = -1, Top = -1, Bottom = -1 };
            if (Native.DwmExtendFrameIntoClientArea(Handle, ref margins) != 0) return;

            // Pure black is what DWM treats as "show the backdrop" for GDI-painted client pixels
            BackColor = Color.Black;
            _webView.DefaultBackgroundColor = Color.Transparent;
            _micaActive = true;
        }
        catch
        {
            // Older Windows or missing dwmapi: keep the solid window
        }
    }

    /// <summary>
    /// Switches the Windows 11 material behind the page: "mica" (opaque, tinted by the wallpaper), "mica-alt"
    /// (stronger wallpaper tint) or "acrylic" (see-through blur of whatever is behind the window). Only works
    /// once Mica was enabled at start-up; returns false otherwise.
    /// </summary>
    public bool SetBackdrop(string kind)
    {
        if (!_micaActive) return false;
        var backdrop = kind switch
        {
            "acrylic" => Native.DwmsbtTransientWindow,
            "mica-alt" => Native.DwmsbtTabbedWindow,
            _ => Native.DwmsbtMainWindow,
        };
        try
        {
            return Native.DwmSetWindowAttribute(Handle, Native.DwmwaSystemBackdropType, ref backdrop, sizeof(int)) == 0;
        }
        catch
        {
            return false;
        }
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        if (Interlocked.Exchange(ref _initialized, 1) == 1) return;
        try
        {
            // Give Windows time to finish the logon session and initialize
            // WebView2 before a background launch begins.
            if (Program.StartedWithWindows)
            {
                await Task.Delay(TimeSpan.FromSeconds(4), _shutdown.Token);
            }

            await InitializeAsync();
        }
        catch (OperationCanceledException) when (_shutdown.IsCancellationRequested)
        {
        }
        catch (Exception ex)
        {
            var details = ex.ToString();
            WriteStartupError(details);

            MessageBox.Show(this,
                Program.StartedWithWindows
                    ? "Streamer Hub could not start automatically. Open it once from the Start menu and try again."
                    : ex.Message,
                "Streamer Hub failed to start",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private async Task InitializeAsync()
    {
        var appData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "StreamerHub");
        var localData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StreamerHub");
        Directory.CreateDirectory(appData);
        Directory.CreateDirectory(localData);

        _settings = new SettingsStore(Path.Combine(appData, "settings.json"));
        SetStartupEnabled(_settings.StartupEnabled);
        ApplyWindowSettings();

        var environmentOptions = new CoreWebView2EnvironmentOptions();
        var debugPort = Environment.GetEnvironmentVariable("STREAMERHUB_DEBUG_PORT");
        // The app does its work (commands, waits, timers) in this page even while it sits in the tray. Hidden, the
        // browser would treat it like a background tab: timers slowed to once a second, and after five minutes
        // to once a minute. These keep it running at full speed when the window is hidden or covered.
        var browserArgs = "--disable-http-cache"
            + " --disable-background-timer-throttling"
            + " --disable-renderer-backgrounding"
            + " --disable-backgrounding-occluded-windows"
            + " --disable-features=IntensiveWakeUpThrottling,CalculateNativeWinOcclusion";
        if (!string.IsNullOrEmpty(debugPort))
        {
            browserArgs += $" --remote-debugging-port={debugPort}";
        }
        environmentOptions.AdditionalBrowserArguments = browserArgs;
        var environment = await CoreWebView2Environment.CreateAsync(
            null, Path.Combine(localData, "WebView2"), environmentOptions);
        await _webView.EnsureCoreWebView2Async(environment);
        try
        {
            await _webView.CoreWebView2.Profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.DiskCache);
        }
        catch { }
        _webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
        _webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
        _webView.CoreWebView2.Settings.IsZoomControlEnabled = false;
        if (_micaActive)
        {
            // Tells the page it can let the backdrop show through (see data-backdrop in App.tsx)
            await _webView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync("window.__nativeBackdrop = 'mica';");
        }

        var wwwroot = Path.Combine(AppContext.BaseDirectory, "wwwroot");
        var devDist = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "dist"));
        if (Directory.Exists(devDist) && File.Exists(Path.Combine(devDist, ".vite", "manifest.json")))
        {
            wwwroot = devDist;
        }
        _webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
            "app.streamerhub", wwwroot, CoreWebView2HostResourceAccessKind.Allow);

        _chatOverlayServer = new ChatOverlayServer(wwwroot, _settings.ChatOverlay, _settings.ObsChat);
        _chatOverlayServer.RegisterOverlays(_settings.ChatOverlays);
        await _chatOverlayServer.StartAsync(_shutdown.Token);
        _host = new HostController(this, _webView, _settings, _chatOverlayServer, appData, _shutdown.Token);
        await _host.InitializeAsync();

        _webView.CoreWebView2.WebMessageReceived += OnWebMessageReceived;
        _webView.CoreWebView2.Navigate("https://app.streamerhub/index.html");
        BringResizeGripsToFront();
        if (Program.StartedWithWindows)
        {
            BeginInvoke(HideToTray);
        }
    }

    private static void WriteStartupError(string details)
    {
        try
        {
            var logDirectory = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                "StreamerHub",
                "logs");
            Directory.CreateDirectory(logDirectory);
            var path = Path.Combine(logDirectory, "startup-error.log");
            File.AppendAllText(path,
                $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] {details}{Environment.NewLine}{Environment.NewLine}");
        }
        catch
        {
            // Startup diagnostics must never prevent the fallback message.
        }
    }

    private void ApplyWindowSettings()
    {
        var window = _settings!.Window;
        if (window.X == int.MinValue || window.Y == int.MinValue)
        {
            // First launch: open large enough that the UI isn't lost on a big monitor
            var (w, h) = DefaultWindowSize(Screen.PrimaryScreen ?? Screen.AllScreens[0]);
            ClientSize = new Size(w, h);
            return;
        }
        var probe = new Point(window.X + Math.Max(40, window.Width / 2), window.Y + 24);
        if (!Screen.AllScreens.Any(s => s.Bounds.Contains(probe))) return;
        StartPosition = FormStartPosition.Manual;
        var width = Math.Max(MinimumSize.Width, window.Width);
        var height = Math.Max(MinimumSize.Height, window.Height);
        var x = window.X;
        var y = window.Y;
        if (!window.SizeUpgraded && window.Width == 1280 && window.Height == 800)
        {
            // Never resized from the old default: move to the new default once, keeping the same screen
            var screen = Screen.FromPoint(probe);
            (width, height) = DefaultWindowSize(screen);
            var area = screen.WorkingArea;
            x = area.X + (area.Width - width) / 2;
            y = area.Y + (area.Height - height) / 2;
        }
        Bounds = new Rectangle(x, y, width, height);
        if (window.Maximized) WindowState = FormWindowState.Maximized;
    }

    /// <summary>~75% of the usable area, never smaller than the old default and never bigger than the screen.</summary>
    private static (int Width, int Height) DefaultWindowSize(Screen screen)
    {
        var area = screen.WorkingArea;
        var width = Math.Min(area.Width, Math.Clamp((int)(area.Width * 0.75), 1280, 2200));
        var height = Math.Min(area.Height, Math.Clamp((int)(area.Height * 0.75), 800, 1300));
        return (width, height);
    }

    private void SaveWindowSettings()
    {
        if (_settings is null) return;
        var maximized = WindowState == FormWindowState.Maximized;
        var bounds = maximized ? RestoreBounds : Bounds;
        _settings.SetWindow(new WindowSettings
        {
            X = bounds.X,
            Y = bounds.Y,
            Width = bounds.Width,
            Height = bounds.Height,
            Maximized = maximized,
            SizeUpgraded = true,
        });
    }

    internal void RestoreAndActivate()
    {
        if (IsDisposed) return;
        if (!Visible || !ShowInTaskbar)
        {
            ShowInTaskbar = true;
            Show();
        }
        if (WindowState == FormWindowState.Minimized)
        {
            WindowState = FormWindowState.Normal;
        }
        if (IsHandleCreated)
        {
            Native.ShowWindow(Handle, Native.SwRestore);
            Native.SetForegroundWindow(Handle);
        }
        Activate();
        Focus();
    }

    private void RestoreFromTray() => RestoreAndActivate();

    private void HideToTray()
    {
        if (IsDisposed) return;
        ShowInTaskbar = false;
        Hide();
    }

    private void ExitFromTray() => ExitWith(CloseTrigger.TrayExit);

    /// <summary>
    /// Closes the app to hand off to the updater.
    ///
    /// The updater waits for this process to exit before running the installer,
    /// so this close must never be diverted to the tray - doing so left the
    /// process alive and the update silently never applied.
    /// </summary>
    internal void ExitForUpdate() => ExitWith(CloseTrigger.UpdateRestart);

    /// <summary>Single path for every close the app initiates itself.</summary>
    private void ExitWith(CloseTrigger trigger)
    {
        if (IsDisposed) return;
        _closeTrigger = trigger;
        _trayIcon.Visible = false;
        Close();
    }

    internal void SetStartupEnabled(bool enabled)
    {
        try
        {
            using var key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run");
            if (key is null) return;
            if (enabled) key.SetValue("StreamerHub", $"\"{Application.ExecutablePath}\" --startup");
            else key.DeleteValue("StreamerHub", false);
        }
        catch
        {
        }
    }

    private void CreateResizeGrips()
    {
        AddResizeGrip(12, Cursors.SizeNS, new Rectangle(EdgeZone, 0, ClientSize.Width - (EdgeZone * 2), EdgeZone), AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right);
        AddResizeGrip(11, Cursors.SizeWE, new Rectangle(ClientSize.Width - EdgeZone, EdgeZone, EdgeZone, ClientSize.Height - (EdgeZone * 2)), AnchorStyles.Top | AnchorStyles.Right | AnchorStyles.Bottom);
        AddResizeGrip(15, Cursors.SizeNS, new Rectangle(EdgeZone, ClientSize.Height - EdgeZone, ClientSize.Width - (EdgeZone * 2), EdgeZone), AnchorStyles.Left | AnchorStyles.Right | AnchorStyles.Bottom);
        AddResizeGrip(10, Cursors.SizeWE, new Rectangle(0, EdgeZone, EdgeZone, ClientSize.Height - (EdgeZone * 2)), AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Bottom);
        AddResizeGrip(13, Cursors.SizeNWSE, new Rectangle(0, 0, EdgeZone, EdgeZone), AnchorStyles.Top | AnchorStyles.Left);
        AddResizeGrip(14, Cursors.SizeNESW, new Rectangle(ClientSize.Width - EdgeZone, 0, EdgeZone, EdgeZone), AnchorStyles.Top | AnchorStyles.Right);
        AddResizeGrip(17, Cursors.SizeNWSE, new Rectangle(ClientSize.Width - EdgeZone, ClientSize.Height - EdgeZone, EdgeZone, EdgeZone), AnchorStyles.Right | AnchorStyles.Bottom);
        AddResizeGrip(16, Cursors.SizeNESW, new Rectangle(0, ClientSize.Height - EdgeZone, EdgeZone, EdgeZone), AnchorStyles.Left | AnchorStyles.Bottom);
    }

    private void AddResizeGrip(int hit, Cursor cursor, Rectangle bounds, AnchorStyles anchor)
    {
        var grip = new TransparentResizeGrip(cursor, () => BeginNativeResize(hit))
        {
            Bounds = bounds,
            Anchor = anchor,
        };
        Controls.Add(grip);
        _resizeGrips.Add(grip);
        grip.BringToFront();
    }

    private void BringResizeGripsToFront()
    {
        foreach (var grip in _resizeGrips) grip.BringToFront();
    }

    private void BeginNativeResize(int hit)
    {
        if (WindowState == FormWindowState.Maximized) return;
        Native.ReleaseCapture();
        Native.SendMessage(Handle, WmNclButtonDown, (IntPtr)hit, IntPtr.Zero);
    }

    internal void StartWindowDrag()
    {
        Native.ReleaseCapture();
        Native.SendMessage(Handle, WmNclButtonDown, (IntPtr)HtCaption, IntPtr.Zero);
    }

    internal bool StartWindowResize(string edge)
    {
        if (WindowState == FormWindowState.Maximized) return false;
        var hit = edge switch
        {
            "left" => 10,
            "right" => 11,
            "top" => 12,
            "top-left" => 13,
            "top-right" => 14,
            "bottom" => 15,
            "bottom-left" => 16,
            "bottom-right" => 17,
            _ => 0,
        };
        if (hit == 0) return false;
        BeginNativeResize(hit);
        return true;
    }
    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.Style |= WsThickFrame;
            return cp;
        }
    }

    private void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        RpcEnvelope? request = null;
        try
        {
            request = JsonSerializer.Deserialize<RpcEnvelope>(e.WebMessageAsJson, Json.Options);
        }
        catch
        {
        }
        if (request is null || request.Kind != "request" || _host is null) return;
        if (request.Channel is Channels.WindowBeginDrag or Channels.WindowBeginResize)
        {
            // Mouse-driven window commands must enter the native move/size loop while
            // the originating pointer is still held down in WebView2.
            _ = HandleRequestAsync(request);
            return;
        }
        _ = Task.Run(() => HandleRequestAsync(request), _shutdown.Token);
    }

    private async Task HandleRequestAsync(RpcEnvelope request)
    {
        object? payload = null;
        string? error = null;
        try
        {
            payload = await _host!.DispatchAsync(request.Channel, request.Payload, _shutdown.Token)
                .ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            error = ex.Message;
        }
        var response = new { v = 1, id = request.Id, kind = "response", channel = request.Channel, payload, error };
        var json = Json.Serialize(response);
        if (IsDisposed || !IsHandleCreated) return;
        if (InvokeRequired) BeginInvoke(() => Post(json));
        else Post(json);
    }

    private void Post(string json)
    {
        try
        {
            _webView.CoreWebView2.PostWebMessageAsJson(json);
        }
        catch
        {
        }
    }

    public IReadOnlyList<KeybindRegistration> ReplaceGlobalHotkeys(IReadOnlyList<ActionKeybind> bindings)
    {
        _hotkeys ??= new GlobalHotkeyManager(Handle);
        return _hotkeys.Replace(bindings);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == GlobalHotkeyManager.MessageId)
        {
            var bindingId = _hotkeys?.Resolve(m.WParam.ToInt32());
            if (bindingId is not null) _host?.PostEvent(StreamerHub.Core.Rpc.Events.KeybindTriggered, new { bindingId });
            m.Result = IntPtr.Zero;
            return;
        }
        if (m.Msg == WmNcActivate && _micaActive)
        {
            // Activation changes must not repaint the (hidden) non-client frame: that is what flashed the borders
            m.LParam = (IntPtr)(-1);
            base.WndProc(ref m);
            return;
        }
        if (m.Msg == WmNcCalcSize && m.WParam != IntPtr.Zero)
        {
            m.Result = IntPtr.Zero;
            return;
        }
        if (m.Msg == WmGetMinMaxInfo)
        {
            base.WndProc(ref m);
            var mmi = Marshal.PtrToStructure<MinMaxInfo>(m.LParam);
            var monitor = Screen.FromHandle(Handle);
            var workArea = monitor.WorkingArea;

            // WM_GETMINMAXINFO expects MaxPosition relative to the monitor,
            // not the desktop's absolute coordinates. Using workArea.Location
            // directly moves maximized windows off-screen on secondary monitors.
            mmi.MaxPosition = new Point(
                workArea.Left - monitor.Bounds.Left,
                workArea.Top - monitor.Bounds.Top);
            mmi.MaxSize = new Point(workArea.Width, workArea.Height);
            Marshal.StructureToPtr(mmi, m.LParam, false);
            return;
        }
        if (m.Msg == WmNcHitTest)
        {
            var hit = GetResizeHit(PointToClient(Cursor.Position));
            if (hit != 0)
            {
                m.Result = (IntPtr)hit;
                return;
            }
        }
        else if (m.Msg == WmSetCursor)
        {
            var zone = GetResizeZone(PointToClient(Cursor.Position));
            if (zone != 0)
            {
                Cursor.Current = CursorForZone(zone);
                m.Result = (IntPtr)1;
                return;
            }
        }
        base.WndProc(ref m);
    }

    private int GetResizeZone(Point pt)
    {
        if (WindowState == FormWindowState.Maximized) return 0;
        var zone = 0;
        if (pt.X <= EdgeZone) zone |= ZoneLeft;
        else if (pt.X >= ClientSize.Width - EdgeZone) zone |= ZoneRight;
        if (pt.Y <= EdgeZone) zone |= ZoneTop;
        else if (pt.Y >= ClientSize.Height - EdgeZone) zone |= ZoneBottom;
        return zone;
    }

    private int GetResizeHit(Point pt) => GetResizeZone(pt) switch
    {
        ZoneTop | ZoneLeft => 13,
        ZoneTop | ZoneRight => 14,
        ZoneBottom | ZoneLeft => 16,
        ZoneBottom | ZoneRight => 17,
        ZoneLeft => 10,
        ZoneRight => 11,
        ZoneTop => 12,
        ZoneBottom => 15,
        _ => 0,
    };

    private static Cursor CursorForZone(int zone) => zone switch
    {
        ZoneTop | ZoneLeft => Cursors.SizeNWSE,
        ZoneTop | ZoneRight => Cursors.SizeNESW,
        ZoneBottom | ZoneLeft => Cursors.SizeNESW,
        ZoneBottom | ZoneRight => Cursors.SizeNWSE,
        ZoneLeft or ZoneRight => Cursors.SizeWE,
        ZoneTop or ZoneBottom => Cursors.SizeNS,
        _ => Cursors.Default,
    };

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        ScheduleWebViewRefresh();
        var maximized = WindowState == FormWindowState.Maximized;
        if (maximized != _lastMaximized)
        {
            _lastMaximized = maximized;
            _host?.PostEvent(Rpc.Events.WindowMaximizedChanged, new { isMaximized = maximized });
        }
    }

    protected override void OnLocationChanged(EventArgs e)
    {
        base.OnLocationChanged(e);
    }

    protected override void OnDpiChanged(DpiChangedEventArgs e)
    {
        base.OnDpiChanged(e);
        ScheduleWebViewRefresh();
    }

    private void ScheduleWebViewRefresh()
    {
        if (_webViewRefreshPending || !_webView.IsHandleCreated || IsDisposed) return;
        _webViewRefreshPending = true;
        BeginInvoke(() =>
        {
            _webViewRefreshPending = false;
            if (_webView.IsDisposed || !_webView.IsHandleCreated) return;
            _webView.Bounds = ClientRectangle;
            _webView.PerformLayout();
            _webView.Invalidate();
            _webView.Update();
        });
    }

    private static void HandleFileDragEnter(object? sender, DragEventArgs e)
    {
        if (e.Data?.GetDataPresent(DataFormats.FileDrop) == true)
        {
            e.Effect = DragDropEffects.Copy;
        }
    }

    private void HandleFileDragDrop(object? sender, DragEventArgs e)
    {
        if (e.Data?.GetData(DataFormats.FileDrop) is string[] files && files.Length > 0)
        {
            var first = files[0];
            if (!string.IsNullOrWhiteSpace(first) && File.Exists(first))
            {
                var ext = Path.GetExtension(first).ToLowerInvariant();
                if (ext is ".webm" or ".mov" or ".mp4" or ".mkv" or ".avi")
                {
                    _host?.PostEvent(StreamerHub.Core.Rpc.Events.AlertsFileDropped, new { filePath = first });
                }
            }
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        // A programmatic Close() also reports UserClosing, so the reason alone
        // cannot distinguish the user closing the window from the app closing
        // itself. _closeTrigger carries that intent.
        var trigger = e.CloseReason == CloseReason.UserClosing ? _closeTrigger : CloseTrigger.System;
        if (ShutdownPolicy.ShouldHideToTray(trigger, _settings?.CloseToTray ?? true))
        {
            e.Cancel = true;
            HideToTray();
            return;
        }

        SaveWindowSettings();
        _trayIcon.Visible = false;
        _trayIcon.Dispose();
        _trayMenu.Dispose();
        _shutdown.Cancel();
        try
        {
            _hotkeys?.Dispose();
            _host?.Dispose();
        }
        catch
        {
        }
        try
        {
            _chatOverlayServer?.Dispose();
        }
        catch
        {
        }
        try
        {
            _settings?.Dispose();
        }
        catch
        {
        }
        base.OnFormClosing(e);
    }
}

