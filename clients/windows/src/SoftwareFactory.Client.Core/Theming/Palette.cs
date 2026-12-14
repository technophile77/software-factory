namespace SoftwareFactory.Client.Core.Theming;

/// <summary>
/// One text colour and the background it is drawn on, named by palette role (not by value),
/// so a test can tell which roles the window really pairs.
/// </summary>
/// <param name="Foreground">The role of the text or glyph colour, such as <c>Text</c>.</param>
/// <param name="Background">The role of the colour behind it, such as <c>Surface</c>.</param>
public sealed record RolePair(string Foreground, string Background)
{
    /// <summary>A readable name for test failures, such as <c>Text on Surface</c>.</summary>
    public string Name => $"{Foreground} on {Background}";
}

/// <summary>
/// The app's colours for one Windows app mode (FR-13). The palette is the only place a colour is
/// written: App.xaml's styles and templates bind to a <c>Brush.&lt;Role&gt;</c> for each role, and
/// <see cref="TextRolePairs"/> and <see cref="NonTextRolePairs"/> list every foreground-on-background
/// pair those styles draw, including the mouse-over, pressed, selected and disabled states. Every
/// text pair must reach WCAG 2.x contrast 4.5:1 (AC-15) and every border pair 3:1; the palette
/// tests check each pair in each mode and that every role is used by some pair.
/// </summary>
/// <example>
/// <c>Palette.Dark["Text"]</c> is <c>#F0F0F0</c>; <c>Palette.Dark.TextPairs()</c> yields
/// <c>("Text on Surface", "#F0F0F0", "#2B2B2B")</c> among others.
/// </example>
public sealed record Palette(
    string Background, string Surface, string Text, string Muted, string Accent, string AccentText,
    string Border, string EngineTextBackground, string EngineTextBorder, string Danger, string Selection, string SelectionText,
    string Hover, string Pressed, string HoverText, string DisabledText)
{
    /// <summary>The palette roles, in the order <see cref="this[string]"/> knows them; each one has a <c>Brush.&lt;Role&gt;</c> resource.</summary>
    public static readonly IReadOnlyList<string> RoleNames =
    [
        nameof(Background), nameof(Surface), nameof(Text), nameof(Muted), nameof(Accent), nameof(AccentText),
        nameof(Border), nameof(EngineTextBackground), nameof(EngineTextBorder), nameof(Danger), nameof(Selection), nameof(SelectionText),
        nameof(Hover), nameof(Pressed), nameof(HoverText), nameof(DisabledText),
    ];

    /// <summary>
    /// Text on a background: every pair is checked at 4.5:1. Hover and Pressed back the mouse-over and
    /// pressed buttons, tabs, combo boxes and menu rows; Selection backs the chosen or highlighted row;
    /// DisabledText on Background and Surface is the text of every disabled control, held to the
    /// full 4.5:1 so a disabled control is still readable.
    /// </summary>
    public static readonly IReadOnlyList<RolePair> TextRolePairs =
    [
        new(nameof(Text), nameof(Background)),
        new(nameof(Text), nameof(Surface)),
        new(nameof(Text), nameof(EngineTextBackground)),
        new(nameof(Muted), nameof(Background)),
        new(nameof(Muted), nameof(Surface)),
        new(nameof(AccentText), nameof(Accent)),
        new(nameof(Accent), nameof(Background)),
        new(nameof(Danger), nameof(Background)),
        new(nameof(Danger), nameof(Surface)),
        new(nameof(SelectionText), nameof(Selection)),
        new(nameof(HoverText), nameof(Hover)),
        new(nameof(HoverText), nameof(Pressed)),
        new(nameof(DisabledText), nameof(Background)),
        new(nameof(DisabledText), nameof(Surface)),
    ];

    /// <summary>
    /// The non-text pairs, each needing 3:1: input and check-box outlines on the window and header
    /// colours, the scroll thumb on its track (it is drawn in Border on Surface), the engine-text marker,
    /// and the splitter grip on its strip (Border on Surface at rest, Accent on Surface when hovered, dragged or focused).
    /// </summary>
    public static readonly IReadOnlyList<RolePair> NonTextRolePairs =
    [
        new(nameof(Border), nameof(Background)),
        new(nameof(Border), nameof(Surface)),
        new(nameof(EngineTextBorder), nameof(Background)),
        new(nameof(Accent), nameof(Surface)),
    ];

    /// <summary>Light mode.</summary>
    public static readonly Palette Light = new(
        Background: "#FFFFFF", Surface: "#F3F3F3", Text: "#1B1B1B", Muted: "#595959", Accent: "#005FB8", AccentText: "#FFFFFF",
        Border: "#8A8A8A", EngineTextBackground: "#FFF8E5", EngineTextBorder: "#8A6D00", Danger: "#B3261E", Selection: "#CCE4F7", SelectionText: "#1B1B1B",
        Hover: "#E5E5E5", Pressed: "#D0D0D0", HoverText: "#1B1B1B", DisabledText: "#6B6B6B");

    /// <summary>Dark mode.</summary>
    public static readonly Palette Dark = new(
        Background: "#1E1E1E", Surface: "#2B2B2B", Text: "#F0F0F0", Muted: "#B4B4B4", Accent: "#4CC2FF", AccentText: "#000000",
        Border: "#7A7A7A", EngineTextBackground: "#2E2A1E", EngineTextBorder: "#D9B44A", Danger: "#FF8A80", Selection: "#264F78", SelectionText: "#FFFFFF",
        Hover: "#3C3C3C", Pressed: "#4A4A4A", HoverText: "#F0F0F0", DisabledText: "#A0A0A0");

    /// <summary>The <c>#RRGGBB</c> colour of a role.</summary>
    /// <param name="role">One of <see cref="RoleNames"/>.</param>
    /// <exception cref="ArgumentException"><paramref name="role"/> is not a palette role.</exception>
    public string this[string role] => role switch
    {
        nameof(Background) => Background,
        nameof(Surface) => Surface,
        nameof(Text) => Text,
        nameof(Muted) => Muted,
        nameof(Accent) => Accent,
        nameof(AccentText) => AccentText,
        nameof(Border) => Border,
        nameof(EngineTextBackground) => EngineTextBackground,
        nameof(EngineTextBorder) => EngineTextBorder,
        nameof(Danger) => Danger,
        nameof(Selection) => Selection,
        nameof(SelectionText) => SelectionText,
        nameof(Hover) => Hover,
        nameof(Pressed) => Pressed,
        nameof(HoverText) => HoverText,
        nameof(DisabledText) => DisabledText,
        _ => throw new ArgumentException($"'{role}' is not a palette role.", nameof(role)),
    };

    /// <summary>The text-on-background pairs the window draws, each needing 4.5:1, as name and the two colours.</summary>
    public IEnumerable<(string Name, string Foreground, string Background)> TextPairs() => Resolve(TextRolePairs);

    /// <summary>The non-text pairs (borders that outline inputs and the engine-text marker), each needing 3:1.</summary>
    public IEnumerable<(string Name, string Foreground, string Background)> BorderPairs() => Resolve(NonTextRolePairs);

    /// <summary>WCAG 2.x contrast ratio of two <c>#RRGGBB</c> colours.</summary>
    /// <see cref="Wcag.ContrastRatio"/>
    public static double Contrast(string a, string b) => Wcag.ContrastRatio(a, b);

    private IEnumerable<(string Name, string Foreground, string Background)> Resolve(IEnumerable<RolePair> pairs) =>
        pairs.Select(p => (p.Name, this[p.Foreground], this[p.Background]));
}
