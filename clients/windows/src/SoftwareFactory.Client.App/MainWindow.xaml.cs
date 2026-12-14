using System.ComponentModel;
using System.Windows;
using System.Windows.Input;
using System.Windows.Threading;
using SoftwareFactory.Client.Core.Settings;

namespace SoftwareFactory.Client.App;

public partial class MainWindow : Window
{
    private readonly MainViewModel _vm;
    private readonly DispatcherTimer _tick;
    private bool _quitting;

    /// <param name="vm">The window's state; its pane sizes are restored by the caller before this runs.</param>
    /// <param name="placement">Where the window was last, or null for the default.</param>
    /// <param name="columnWidths">Saved DataGrid column widths by <see cref="ColumnLayout"/> id, or null for the XAML widths.</param>
    public MainWindow(MainViewModel vm, WindowPlacement? placement, IReadOnlyDictionary<string, SizeSetting>? columnWidths = null)
    {
        InitializeComponent();
        _vm = vm;
        DataContext = vm;
        ColumnLayout.Apply(this, columnWidths);
        if (placement is { Width: >= 720, Height: >= 420 } p && OnScreen(p))
        {
            Left = p.Left;
            Top = p.Top;
            Width = p.Width;
            Height = p.Height;
            if (p.Maximized) WindowState = WindowState.Maximized;
        }
        // Countdowns and run times move every second even when nothing new arrives.
        _tick = new DispatcherTimer(TimeSpan.FromSeconds(1), DispatcherPriority.Background, (_, _) => _vm.Refresh(), Dispatcher);
        _tick.Start();
        InputBindings.Add(new KeyBinding(new RelayCommandAdapter(() => ProjectFilterBox.Focus()), Key.P, ModifierKeys.Control));
        InputBindings.Add(new KeyBinding(new RelayCommandAdapter(() => QuitRequested?.Invoke()), Key.Q, ModifierKeys.Control));
        vm.Transcript.CollectionChanged += (_, _) => FollowTranscript();
        vm.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(MainViewModel.Details) && vm.Details is null) ReturnFocusToInbox();
        };
    }

    // The decision pane empties on Escape; its controls vanish with it, so focus goes back to the list (FR-12).
    private void ReturnFocusToInbox()
    {
        if (_vm.SelectedTab != MainViewModel.InboxTab) return;
        Dispatcher.BeginInvoke(() => InboxGrid.Focus(), DispatcherPriority.Input);
    }

    /// <summary>Raised for Ctrl+Q: the app closes sessions and exits.</summary>
    public event Action? QuitRequested;

    /// <summary>When true, closing hides the window to the tray instead of quitting (FR-14).</summary>
    public bool KeepInTray { get; set; } = true;

    /// <summary>The window's placement for the settings file.</summary>
    public WindowPlacement Placement =>
        new(RestoreBounds.Left, RestoreBounds.Top, RestoreBounds.Width, RestoreBounds.Height, WindowState == WindowState.Maximized);

    /// <summary>The DataGrid column widths for the settings file.</summary>
    public Dictionary<string, SizeSetting> ColumnWidths => ColumnLayout.Capture(this);

    /// <summary>Closes for real, from Quit.</summary>
    public void CloseForQuit()
    {
        _quitting = true;
        _tick.Stop();
        Close();
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        ArgumentNullException.ThrowIfNull(e);
        if (!_quitting)
        {
            e.Cancel = true;
            if (KeepInTray) Hide();
            else QuitRequested?.Invoke();
            return;
        }
        base.OnClosing(e);
    }

    private static bool OnScreen(WindowPlacement p) =>
        p.Left + 100 < SystemParameters.VirtualScreenLeft + SystemParameters.VirtualScreenWidth
        && p.Top + 50 < SystemParameters.VirtualScreenTop + SystemParameters.VirtualScreenHeight
        && p.Left + p.Width > SystemParameters.VirtualScreenLeft + 100
        && p.Top >= SystemParameters.VirtualScreenTop - 10;

    private void InboxGrid_MouseDoubleClick(object sender, MouseButtonEventArgs e) => _vm.OpenSelected();

    private void InboxGrid_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Enter) return;
        e.Handled = true;
        _vm.OpenSelected();
    }

    // Follows the newest line unless the owner scrolled up (F-024 FR-7).
    private void FollowTranscript()
    {
        if (TranscriptList.Items.Count == 0) return;
        var viewer = FindScrollViewer(TranscriptList);
        if (viewer is null || viewer.VerticalOffset >= viewer.ScrollableHeight - 2)
            TranscriptList.ScrollIntoView(TranscriptList.Items[^1]);
    }

    private static System.Windows.Controls.ScrollViewer? FindScrollViewer(DependencyObject root)
    {
        if (root is System.Windows.Controls.ScrollViewer v) return v;
        for (var i = 0; i < System.Windows.Media.VisualTreeHelper.GetChildrenCount(root); i++)
            if (FindScrollViewer(System.Windows.Media.VisualTreeHelper.GetChild(root, i)) is { } found) return found;
        return null;
    }

    private sealed class RelayCommandAdapter(Action run) : ICommand
    {
        public event EventHandler? CanExecuteChanged { add { } remove { } }
        public bool CanExecute(object? parameter) => true;
        public void Execute(object? parameter) => run();
    }
}
