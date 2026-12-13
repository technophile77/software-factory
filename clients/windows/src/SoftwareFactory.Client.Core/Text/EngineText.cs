using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace SoftwareFactory.Client.Core.Text;

/// <summary>
/// Makes engine and agent text safe to show (F-030 SR-1), with the same rules as the
/// console's <c>clean</c> (engine/src/mcp/text.ts): escape sequences go whole, and
/// controls, format characters (bidi, zero-width, tags), private use, unassigned code
/// points, surrogates and line separators are dropped.
/// </summary>
public static partial class EngineText
{
    // CSI and OSC sequences go whole: dropping only ESC would leave "[31m" behind.
    [GeneratedRegex(@"(?:\x1b\[|\u009b)[0-?]*[ -/]*[@-~]|(?:\x1b\]|\u009d)[^\x07\x1b\u009c]*(?:\x07|\x1b\\|\u009c)?|\x1b[@-_]")]
    private static partial Regex Ansi();

    /// <summary>Returns <paramref name="text"/> cleaned; with <paramref name="singleLine"/> newlines and tabs become spaces.</summary>
    public static string Clean(string? text, bool singleLine = false)
    {
        if (string.IsNullOrEmpty(text)) return string.Empty;
        var stripped = Ansi().Replace(text, string.Empty);
        var sb = new StringBuilder(stripped.Length);
        for (var i = 0; i < stripped.Length; i++)
        {
            var c = stripped[i];
            if (c == '\n' || c == '\t')
            {
                sb.Append(singleLine ? ' ' : c);
                continue;
            }
            int cp;
            if (char.IsHighSurrogate(c) && i + 1 < stripped.Length && char.IsLowSurrogate(stripped[i + 1]))
            {
                cp = char.ConvertToUtf32(c, stripped[i + 1]);
                if (!Dropped(cp)) sb.Append(c).Append(stripped[i + 1]);
                i++;
                continue;
            }
            cp = c;
            if (!Dropped(cp)) sb.Append(c);
        }
        return sb.ToString();
    }

    /// <summary>The first <paramref name="n"/> characters, never splitting a surrogate pair.</summary>
    public static string Head(string text, int n)
    {
        ArgumentNullException.ThrowIfNull(text);
        if (text.Length <= n) return text;
        var cut = char.IsHighSurrogate(text[n - 1]) ? n - 1 : n;
        return text[..cut];
    }

    private static bool Dropped(int cp)
    {
        if (Invisible(cp)) return true;
        if (cp is >= 0xD800 and <= 0xDFFF) return true;
        var cat = CharUnicodeInfo.GetUnicodeCategory(cp);
        return cat is UnicodeCategory.Control or UnicodeCategory.Format or UnicodeCategory.PrivateUse
            or UnicodeCategory.OtherNotAssigned or UnicodeCategory.Surrogate
            or UnicodeCategory.LineSeparator or UnicodeCategory.ParagraphSeparator;
    }

    // Invisible characters in visible categories; variation selectors can carry bytes the owner never sees.
    private static bool Invisible(int cp) =>
        cp is 0x034F or 0x115F or 0x1160 or 0x17B4 or 0x17B5 or 0x180F or 0x2800 or 0x3164 or 0xFFA0 or 0x16FE4
        || cp is >= 0x180B and <= 0x180D
        || cp is >= 0xFE00 and <= 0xFE0F
        || cp is >= 0xE0100 and <= 0xE01EF;
}
