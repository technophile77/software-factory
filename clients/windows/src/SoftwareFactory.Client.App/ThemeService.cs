using System.Windows;
using System.Windows.Media;
using Microsoft.Win32;
using SoftwareFactory.Client.Core.Theming;

namespace SoftwareFactory.Client.App;

/// <summary>Follows the Windows app theme, light or dark, and switches live (FR-13).</summary>
public sealed class ThemeService : IDisposable
{
    private readonly Application _app;

    public ThemeService(Application app)
    {
        _app = app;
        Apply();
        SystemEvents.UserPreferenceChanged += OnPreferenceChanged;
    }

    /// <summary>True when Windows apps use the light theme (the default when the setting can't be read).</summary>
    public static bool AppsUseLight()
    {
        using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
        return key?.GetValue("AppsUseLightTheme") is not int v || v != 0;
    }

    public void Apply()
    {
        var p = AppsUseLight() ? Palette.Light : Palette.Dark;
        Set("Brush.Background", p.Background);
        Set("Brush.Surface", p.Surface);
        Set("Brush.Text", p.Text);
        Set("Brush.Muted", p.Muted);
        Set("Brush.Accent", p.Accent);
        Set("Brush.AccentText", p.AccentText);
        Set("Brush.Border", p.Border);
        Set("Brush.EngineTextBackground", p.EngineTextBackground);
        Set("Brush.EngineTextBorder", p.EngineTextBorder);
        Set("Brush.Danger", p.Danger);
        Set("Brush.Selection", p.Selection);
        Set("Brush.SelectionText", p.SelectionText);
    }

    private void Set(string key, string hex)
    {
        var brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
        brush.Freeze();
        _app.Resources[key] = brush;
    }

    private void OnPreferenceChanged(object sender, UserPreferenceChangedEventArgs e)
    {
        if (e.Category is UserPreferenceCategory.General or UserPreferenceCategory.Color or UserPreferenceCategory.VisualStyle)
            _app.Dispatcher.BeginInvoke(Apply);
    }

    public void Dispose() => SystemEvents.UserPreferenceChanged -= OnPreferenceChanged;
}
