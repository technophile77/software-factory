using System.Windows;
using System.Windows.Media;
using Microsoft.Win32;
using SoftwareFactory.Client.Core.Theming;

namespace SoftwareFactory.Client.App;

/// <summary>
/// Follows the Windows app theme, light or dark, and switches live (FR-13). In Windows high
/// contrast mode the palette is taken from the system colours the user chose.
/// </summary>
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

    /// <summary>
    /// The palette for the current Windows settings: the system colours in high contrast mode,
    /// otherwise light or dark by the app mode.
    /// </summary>
    public static Palette CurrentPalette() =>
        SystemParameters.HighContrast ? HighContrastPalette() : AppsUseLight() ? Palette.Light : Palette.Dark;

    /// <summary>
    /// Maps each role to the Windows system colour that high contrast themes guarantee readable for
    /// that use (window text on the window, control text on controls, highlight text on highlight).
    /// </summary>
    public static Palette HighContrastPalette() => new(
        Background: Hex(SystemColors.WindowColor), Surface: Hex(SystemColors.ControlColor), Text: Hex(SystemColors.WindowTextColor),
        Muted: Hex(SystemColors.GrayTextColor), Accent: Hex(SystemColors.HotTrackColor), AccentText: Hex(SystemColors.WindowColor),
        Border: Hex(SystemColors.WindowTextColor), EngineTextBackground: Hex(SystemColors.WindowColor), EngineTextBorder: Hex(SystemColors.HotTrackColor),
        Danger: Hex(SystemColors.WindowTextColor), Selection: Hex(SystemColors.HighlightColor), SelectionText: Hex(SystemColors.HighlightTextColor),
        Hover: Hex(SystemColors.HighlightColor), Pressed: Hex(SystemColors.HighlightColor), HoverText: Hex(SystemColors.HighlightTextColor),
        DisabledText: Hex(SystemColors.GrayTextColor));

    /// <summary>Sets every <c>Brush.&lt;Role&gt;</c> resource from the palette for the current Windows settings.</summary>
    public void Apply() => Apply(CurrentPalette());

    /// <summary>Sets every <c>Brush.&lt;Role&gt;</c> resource from a palette; the window's styles pick the change up live.</summary>
    public void Apply(Palette palette)
    {
        ArgumentNullException.ThrowIfNull(palette);
        foreach (var role in Palette.RoleNames)
            Set($"Brush.{role}", palette[role]);
    }

    private static string Hex(Color c) => $"#{c.R:X2}{c.G:X2}{c.B:X2}";

    private void Set(string key, string hex)
    {
        var brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(hex));
        brush.Freeze();
        _app.Resources[key] = brush;
    }

    private void OnPreferenceChanged(object sender, UserPreferenceChangedEventArgs e)
    {
        if (e.Category is UserPreferenceCategory.General or UserPreferenceCategory.Color or UserPreferenceCategory.VisualStyle or UserPreferenceCategory.Accessibility)
            _app.Dispatcher.BeginInvoke(() => Apply());
    }

    public void Dispose() => SystemEvents.UserPreferenceChanged -= OnPreferenceChanged;
}
