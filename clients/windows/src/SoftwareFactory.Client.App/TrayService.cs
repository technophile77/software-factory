using System.Drawing;
using System.Windows.Forms;
using SoftwareFactory.Client.Core.State;
using SoftwareFactory.Client.Core.Text;

namespace SoftwareFactory.Client.App;

/// <summary>
/// The tray icon and its notifications (FR-17, A-6): Windows Forms' NotifyIcon, whose
/// balloon tips show as Windows notifications. A notification names the project, the
/// item's kind and id and its title, never section text or private detail (SR-3).
/// </summary>
public sealed class TrayService : IDisposable
{
    private readonly NotifyIcon _icon = new();
    private readonly Icon _plain;
    private readonly Icon _dotted;
    private readonly Action _open;
    private readonly Action<Waiting> _openItem;
    private readonly Action _quit;
    private readonly Func<bool> _windowInFront;
    private Waiting? _lastShown;
    private DateTimeOffset _pausedUntil;

    public TrayService(Action open, Action<Waiting> openItem, Action quit, Func<bool> windowInFront)
    {
        _open = open;
        _openItem = openItem;
        _quit = quit;
        _windowInFront = windowInFront;
        _plain = (Icon)SystemIcons.Application.Clone();
        _dotted = Dotted(_plain);
        _icon.Icon = _plain;
        _icon.Text = "Factory";
        _icon.Visible = true;
        var menu = new ContextMenuStrip();
        menu.Items.Add("Open", null, (_, _) => _open());
        menu.Items.Add("Pause notifications for 1 hour", null, (_, _) => _pausedUntil = DateTimeOffset.UtcNow.AddHours(1));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Quit", null, (_, _) => _quit());
        _icon.ContextMenuStrip = menu;
        _icon.DoubleClick += (_, _) => _open();
        _icon.BalloonTipClicked += (_, _) =>
        {
            if (_lastShown is { } w) _openItem(w);
            else _open();
        };
    }

    /// <summary>Shows the dot while anything waits on the owner.</summary>
    public void SetWaiting(int count)
    {
        _icon.Icon = count > 0 ? _dotted : _plain;
        _icon.Text = count > 0 ? $"Factory: {count} waiting" : "Factory";
    }

    /// <summary>One notification for a new waiting thing, unless paused or the window is in front.</summary>
    public void Notify(Waiting w)
    {
        ArgumentNullException.ThrowIfNull(w);
        if (DateTimeOffset.UtcNow < _pausedUntil || _windowInFront()) return;
        _lastShown = w;
        var what = w.Kind == "question" ? $"{w.Project}: {w.Id} has an interview question" : $"{w.Project}: {Kind(w.Kind)} {w.Id} needs your answer";
        _icon.ShowBalloonTip(10_000, what, EngineText.Head(EngineText.Clean(w.Title, singleLine: true), 200), ToolTipIcon.Info);
    }

    private static string Kind(string kind) => kind.Length == 0 ? kind : char.ToUpperInvariant(kind[0]) + kind[1..];

    private static Icon Dotted(Icon baseIcon)
    {
        using var bmp = baseIcon.ToBitmap();
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            var d = bmp.Width / 2;
            g.FillEllipse(Brushes.OrangeRed, bmp.Width - d, 0, d, d);
        }
        var handle = bmp.GetHicon();
        return (Icon)Icon.FromHandle(handle).Clone();
    }

    public void Dispose()
    {
        _icon.Visible = false;
        _icon.Dispose();
        _plain.Dispose();
        _dotted.Dispose();
    }
}
