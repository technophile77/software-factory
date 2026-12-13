using System.Globalization;

namespace SoftwareFactory.Client.Core.Theming;

/// <summary>
/// WCAG 2.x colour maths, kept free of any UI framework so the readability tests run on every OS.
/// </summary>
public static class Wcag
{
    /// <summary>The WCAG AA contrast needed by normal-size text (success criterion 1.4.3).</summary>
    public const double TextMinimum = 4.5;

    /// <summary>The WCAG contrast needed by borders and other non-text parts of a control (success criterion 1.4.11).</summary>
    public const double NonTextMinimum = 3.0;

    /// <summary>
    /// The relative luminance of a colour, 0 (black) to 1 (white): each sRGB channel is linearised,
    /// then weighted 0.2126 red, 0.7152 green, 0.0722 blue.
    /// </summary>
    /// <param name="hex">An opaque colour written <c>#RRGGBB</c>.</param>
    /// <exception cref="FormatException"><paramref name="hex"/> is not <c>#RRGGBB</c>.</exception>
    /// <example><c>Wcag.RelativeLuminance("#FFFFFF")</c> is 1; <c>"#000000"</c> is 0.</example>
    public static double RelativeLuminance(string hex)
    {
        ArgumentNullException.ThrowIfNull(hex);
        if (hex.Length != 7 || hex[0] != '#')
            throw new FormatException($"'{hex}' is not a #RRGGBB colour.");
        double Channel(int i)
        {
            if (!int.TryParse(hex.AsSpan(1 + i * 2, 2), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var value))
                throw new FormatException($"'{hex}' is not a #RRGGBB colour.");
            var c = value / 255.0;
            return c <= 0.04045 ? c / 12.92 : Math.Pow((c + 0.055) / 1.055, 2.4);
        }
        return 0.2126 * Channel(0) + 0.7152 * Channel(1) + 0.0722 * Channel(2);
    }

    /// <summary>
    /// The WCAG contrast ratio of two colours, from 1 (identical) to 21 (black on white), the same
    /// whichever is the text and whichever the background.
    /// </summary>
    /// <param name="a">An opaque colour written <c>#RRGGBB</c>.</param>
    /// <param name="b">An opaque colour written <c>#RRGGBB</c>.</param>
    /// <exception cref="FormatException">Either colour is not <c>#RRGGBB</c>.</exception>
    /// <example><c>Wcag.ContrastRatio("#000000", "#FFFFFF")</c> is 21; <c>("#767676", "#FFFFFF")</c> is about 4.54.</example>
    public static double ContrastRatio(string a, string b)
    {
        var la = RelativeLuminance(a);
        var lb = RelativeLuminance(b);
        return (Math.Max(la, lb) + 0.05) / (Math.Min(la, lb) + 0.05);
    }
}
