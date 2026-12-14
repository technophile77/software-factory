namespace SoftwareFactory.Client.Core.Settings;

/// <summary>
/// A pane or column size as the window's grids hold it: a number and whether it is a star weight or
/// device-independent pixels. It mirrors WPF's GridLength without Core depending on WPF.
/// </summary>
/// <example><c>new SizeSetting(320, Star: false)</c> is a 320-pixel pane; <c>new SizeSetting(2, Star: true)</c> takes twice the share of a <c>1*</c> sibling.</example>
public sealed record SizeSetting(double Value, bool Star)
{
    /// <summary>Largest pixel size kept; anything bigger is a damaged file, not a layout.</summary>
    public const double MaxPixels = 10_000;

    /// <summary>Largest star weight kept.</summary>
    public const double MaxStar = 1_000;

    /// <summary>Smallest star weight kept, so a pane never shrinks to nothing.</summary>
    public const double MinStar = 0.05;

    /// <summary>
    /// The size as it may safely be applied, or null when it is unusable (NaN, infinite, zero or negative)
    /// and the caller should keep its default. Pixel sizes are raised to <paramref name="minPixels"/> and both
    /// kinds are capped, so a hand-edited file can not make a pane invisible or enormous.
    /// </summary>
    /// <param name="minPixels">The smallest pixel size the control allows (50 for a column, 20 for a pane).</param>
    /// <example><c>new SizeSetting(10, false).Sanitized(50)</c> is 50 pixels; <c>new SizeSetting(-3, false).Sanitized(50)</c> is null.</example>
    public SizeSetting? Sanitized(double minPixels)
    {
        if (!double.IsFinite(Value) || Value <= 0) return null;
        return Star
            ? this with { Value = Math.Clamp(Value, MinStar, MaxStar) }
            : this with { Value = Math.Clamp(Value, minPixels, MaxPixels) };
    }
}

/// <summary>
/// The sizes the splitters set in the main window (F-030 FR-13). A null entry means "never moved": the
/// window keeps its built-in size for that pane.
/// </summary>
public sealed record PaneSizes
{
    /// <summary>Smallest pixel size a pane may be restored to.</summary>
    public const double MinPanePixels = 20;

    /// <summary>Height of the Inbox list.</summary>
    public SizeSetting? InboxList { get; init; }

    /// <summary>Height of the decision pane under the Inbox list.</summary>
    public SizeSetting? Decision { get; init; }

    /// <summary>Width of the side pane.</summary>
    public SizeSetting? SidePane { get; init; }

    /// <summary>Height of the side pane's Features list.</summary>
    public SizeSetting? SideFeatures { get; init; }

    /// <summary>Height of the side pane's Agents list.</summary>
    public SizeSetting? SideAgents { get; init; }

    /// <summary>The same sizes with every unusable entry replaced by null.</summary>
    public PaneSizes Sanitized() => new()
    {
        InboxList = InboxList?.Sanitized(MinPanePixels),
        Decision = Decision?.Sanitized(MinPanePixels),
        SidePane = SidePane?.Sanitized(MinPanePixels),
        SideFeatures = SideFeatures?.Sanitized(MinPanePixels),
        SideAgents = SideAgents?.Sanitized(MinPanePixels),
    };
}
