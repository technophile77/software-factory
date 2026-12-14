using System.IO;
using System.Windows;
using System.Windows.Threading;
using SoftwareFactory.Client.Core.Settings;
using SoftwareFactory.Client.Core.State;
using SoftwareFactory.Client.Native;

namespace SoftwareFactory.Client.App;

// The application object lives for the whole process; Quit disposes what it owns.
[System.Diagnostics.CodeAnalysis.SuppressMessage("Design", "CA1001", Justification = "Disposed in Quit")]
public partial class App : Application
{
    private string _settingsPath = string.Empty;
    private AppSettings _settings = new();
    private FactoryState? _state;
    private MainViewModel? _vm;
    private MainWindow? _window;
    private TrayService? _tray;
    private ThemeService? _theme;
    private bool _refreshQueued;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        _settingsPath = AppSettings.DefaultPath();
        _settings = AppSettings.Load(_settingsPath);
        _theme = new ThemeService(this);

        var log = new LogBook(TimeProvider.System);
        _state = new FactoryState(new IndexFile(IndexFile.DefaultPath(_settings.EngineHome)), new PipeOpener(), TimeProvider.System, log);
        _vm = new MainViewModel(_state, TimeProvider.System, _settings.ProjectFilter, _settings.TranscriptOn);
        if (_settings.Panes is { } panes) _vm.Panes = panes;
        _window = new MainWindow(_vm, _settings.Window, _settings.ColumnWidths) { KeepInTray = _settings.KeepInTray };
        _window.QuitRequested += Quit;
        _tray = new TrayService(ShowWindow, w => { ShowWindow(); _vm.Open(w.Project, w.Id, w.Kind == "question"); }, Quit,
            () => _window.IsVisible && _window.IsActive);

        // State changes arrive on background threads; one queued refresh at a time keeps the window responsive.
        _state.Changed += () =>
        {
            if (_refreshQueued) return;
            _refreshQueued = true;
            Dispatcher.BeginInvoke(DispatcherPriority.Background, () =>
            {
                _refreshQueued = false;
                _vm.Refresh();
                _tray.SetWaiting(_vm.WaitingCount);
            });
        };
        _state.WaitingAppeared += w => Dispatcher.BeginInvoke(() => _tray.Notify(w));
        _state.Start();
        _vm.Refresh();
        _window.Show();
    }

    private void ShowWindow()
    {
        if (_window is null) return;
        _window.Show();
        if (_window.WindowState == WindowState.Minimized) _window.WindowState = WindowState.Normal;
        _window.Activate();
    }

    private async void Quit()
    {
        if (_window is null || _state is null || _vm is null) return;
        SaveSettings();
        _vm.Details = null;
        _window.CloseForQuit();
        _tray?.Dispose();
        _theme?.Dispose();
        // Closes every console and interview session (FR-14).
        await _state.DisposeAsync();
        Shutdown(0);
    }

    private void SaveSettings()
    {
        try
        {
            (_settings with
            {
                ProjectFilter = _vm!.ProjectFilterSetting,
                TranscriptOn = _vm.TranscriptOn,
                KeepInTray = _window!.KeepInTray,
                Window = _window.Placement,
                Panes = _vm.Panes,
                ColumnWidths = _window.ColumnWidths,
            }).Save(_settingsPath);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // Settings are a convenience; failing to save them must not stop the app from quitting.
        }
    }
}
