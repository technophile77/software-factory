using System.Globalization;

namespace SoftwareFactory.Client.Core.Theming;

/// <summary>
/// The app's colours for one Windows app mode (FR-13). Every text colour is chosen to
/// reach WCAG 2.2 contrast 4.5:1 on the backgrounds it is drawn on (AC-15); the
/// palette tests check each pair.
/// </summary>
public sealed record Palette(
    string Background, string Surface, string Text, string Muted, string Accent, string AccentText,
    string Border, string EngineTextBackground, string EngineTextBorder, string Danger, string Selection, string SelectionText)
{
    /// <summary>Light mode.</summary>
    public static readonly Palette Light = new(
        Background: "#FFFFFF", Surface: "#F3F3F3", Text: "#1B1B1B", Muted: "#595959", Accent: "#005FB8", AccentText: "#FFFFFF",
        Border: "#8A8A8A", EngineTextBackground: "#FFF8E5", EngineTextBorder: "#8A6D00", Danger: "#B3261E", Selection: "#CCE4F7", SelectionText: "#1B1B1B");

    /// <summary>Dark mode.</summary>
    public static readonly Palette Dark = new(
        Background: "#1E1E1E", Surface: "#2B2B2B", Text: "#F0F0F0", Muted: "#B4B4B4", Accent: "#4CC2FF", AccentText: "#000000",
        Border: "#7A7A7A", EngineTextBackground: "#2E2A1E", EngineTextBorder: "#D9B44A", Danger: "#FF8A80", Selection: "#264F78", SelectionText: "#FFFFFF");

    /// <summary>The text-on-background pairs the window draws, each needing 4.5:1.</summary>
    public IEnumerable<(string Name, string Foreground, string Background)> TextPairs()
    {
        yield return ("Text on Background", Text, Background);
        yield return ("Text on Surface", Text, Surface);
        yield return ("Text on EngineTextBackground", Text, EngineTextBackground);
        yield return ("Muted on Background", Muted, Background);
        yield return ("Muted on Surface", Muted, Surface);
        yield return ("AccentText on Accent", AccentText, Accent);
        yield return ("Accent on Background", Accent, Background);
        yield return ("Danger on Background", Danger, Background);
        yield return ("Danger on Surface", Danger, Surface);
        yield return ("SelectionText on Selection", SelectionText, Selection);
    }

    /// <summary>The non-text pairs (borders that outline inputs and the engine-text marker), each needing 3:1.</summary>
    public IEnumerable<(string Name, string Foreground, string Background)> BorderPairs()
    {
        yield return ("Border on Background", Border, Background);
        yield return ("EngineTextBorder on Background", EngineTextBorder, Background);
    }

    /// <summary>WCAG 2.2 contrast ratio of two <c>#RRGGBB</c> colours.</summary>
    public static double Contrast(string a, string b)
    {
        var la = Luminance(a);
        var lb = Luminance(b);
        return (Math.Max(la, lb) + 0.05) / (Math.Min(la, lb) + 0.05);
    }

    private static double Luminance(string hex)
    {
        ArgumentNullException.ThrowIfNull(hex);
        double Channel(int i)
        {
            var c = int.Parse(hex.AsSpan(1 + i * 2, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture) / 255.0;
            return c <= 0.04045 ? c / 12.92 : Math.Pow((c + 0.055) / 1.055, 2.4);
        }
        return 0.2126 * Channel(0) + 0.7152 * Channel(1) + 0.0722 * Channel(2);
    }
}
