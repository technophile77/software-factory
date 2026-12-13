using SoftwareFactory.Client.Core.Settings;
using SoftwareFactory.Client.Core.Theming;

namespace SoftwareFactory.Client.Core.Tests;

public class WcagTests
{
    [Fact]
    public void BlackOnWhite_IsTwentyOneToOne() =>
        Assert.Equal(21, Wcag.ContrastRatio("#000000", "#FFFFFF"), 6);

    [Theory]
    [InlineData("#000000")]
    [InlineData("#FFFFFF")]
    [InlineData("#767676")]
    [InlineData("#4CC2FF")]
    public void AColourAgainstItself_IsOneToOne(string colour) =>
        Assert.Equal(1, Wcag.ContrastRatio(colour, colour), 9);

    // Ratios published for these pairs: #767676 is the lightest grey that passes AA on white, and
    // red on white is the well-known "4:1" example; blue and #595959 (7:1, AAA) are WebAIM's.
    [Theory]
    [InlineData("#767676", "#FFFFFF", 4.54)]
    [InlineData("#777777", "#FFFFFF", 4.48)]
    [InlineData("#595959", "#FFFFFF", 7.00)]
    [InlineData("#FF0000", "#FFFFFF", 4.00)]
    [InlineData("#0000FF", "#FFFFFF", 8.59)]
    [InlineData("#808080", "#000000", 5.32)]
    public void PublishedPairs_MatchToTwoDecimals(string a, string b, double expected) =>
        Assert.Equal(expected, Wcag.ContrastRatio(a, b), 2);

    // The channel weights of the WCAG definition: a pure primary's luminance is its weight.
    [Theory]
    [InlineData("#FF0000", 0.2126)]
    [InlineData("#00FF00", 0.7152)]
    [InlineData("#0000FF", 0.0722)]
    [InlineData("#808080", 0.2159)]
    public void RelativeLuminance_UsesTheWcagWeightsAndLinearisation(string colour, double expected) =>
        Assert.Equal(expected, Wcag.RelativeLuminance(colour), 4);

    [Fact]
    public void Contrast_DoesNotDependOnWhichColourIsTheText()
    {
        var random = new Random(30);
        for (var i = 0; i < 500; i++)
        {
            var a = RandomColour(random);
            var b = RandomColour(random);
            var ratio = Wcag.ContrastRatio(a, b);
            Assert.Equal(ratio, Wcag.ContrastRatio(b, a), 12);
            Assert.InRange(ratio, 1, 21.0000001);
        }
    }

    [Fact]
    public void Contrast_GrowsAsAGreyMovesAwayFromWhite()
    {
        var previous = 1.0;
        for (var level = 255; level >= 0; level -= 5)
        {
            var grey = $"#{level:X2}{level:X2}{level:X2}";
            var ratio = Wcag.ContrastRatio(grey, "#FFFFFF");
            Assert.True(ratio >= previous, $"{grey} gave {ratio} after {previous}");
            previous = ratio;
        }
    }

    [Theory]
    [InlineData("FFFFFF")]
    [InlineData("#FFF")]
    [InlineData("#GGGGGG")]
    [InlineData("#FFFFFFFF")]
    [InlineData("")]
    public void AColourThatIsNotRrggbb_IsRejected(string colour) =>
        Assert.Throws<FormatException>(() => Wcag.RelativeLuminance(colour));

    [Fact]
    public void ANullColour_IsRejected() =>
        Assert.Throws<ArgumentNullException>(() => Wcag.RelativeLuminance(null!));

    private static string RandomColour(Random random) => $"#{random.Next(0x1000000):X6}";
}

public class PaletteTests
{
    public static TheoryData<string> Modes => ["Light", "Dark"];

    private static Palette Of(string mode) => mode == "Light" ? Palette.Light : Palette.Dark;

    /// <summary>What the palette gets wrong, as readable lines: pairs under their minimum ratio.</summary>
    private static List<string> Failures(Palette p)
    {
        var failures = new List<string>();
        foreach (var (name, fg, bg) in p.TextPairs())
            if (Wcag.ContrastRatio(fg, bg) < Wcag.TextMinimum) failures.Add($"{name} is {Wcag.ContrastRatio(fg, bg):0.00}:1, text needs 4.5");
        foreach (var (name, fg, bg) in p.BorderPairs())
            if (Wcag.ContrastRatio(fg, bg) < Wcag.NonTextMinimum) failures.Add($"{name} is {Wcag.ContrastRatio(fg, bg):0.00}:1, borders need 3");
        return failures;
    }

    [Theory]
    [MemberData(nameof(Modes))]
    public void EveryTextColour_ReachesFourAndAHalfToOne(string mode)
    {
        foreach (var (name, fg, bg) in Of(mode).TextPairs())
            Assert.True(Palette.Contrast(fg, bg) >= 4.5, $"{mode}: {name} is {Palette.Contrast(fg, bg):0.00}:1");
    }

    [Theory]
    [MemberData(nameof(Modes))]
    public void Borders_ReachThreeToOne(string mode)
    {
        foreach (var (name, fg, bg) in Of(mode).BorderPairs())
            Assert.True(Palette.Contrast(fg, bg) >= 3, $"{mode}: {name} is {Palette.Contrast(fg, bg):0.00}:1");
    }

    [Theory]
    [MemberData(nameof(Modes))]
    public void EveryPalette_PassesTheWholeReadabilityCheck(string mode) =>
        Assert.Empty(Failures(Of(mode)));

    [Fact]
    public void TheReadabilityCheck_FlagsAPaletteWithUnreadableState()
    {
        // The reported bug: light text on the light default face of a combo box or tab.
        var bad = Palette.Dark with { Surface = "#E6E6E6" };
        var failures = Failures(bad);
        Assert.Contains(failures, f => f.StartsWith("Text on Surface", StringComparison.Ordinal));
        Assert.Contains(failures, f => f.StartsWith("Muted on Surface", StringComparison.Ordinal));
    }

    [Theory]
    [MemberData(nameof(Modes))]
    public void EveryRole_IsUsedByAtLeastOnePair(string mode)
    {
        var used = Palette.TextRolePairs.Concat(Palette.NonTextRolePairs)
            .SelectMany(p => new[] { p.Foreground, p.Background })
            .ToHashSet();
        Assert.Empty(Palette.RoleNames.Where(r => !used.Contains(r)).Select(r => $"{mode}: role {r} is in no checked pair"));
    }

    [Fact]
    public void RoleNames_AreExactlyThePaletteProperties()
    {
        var properties = typeof(Palette).GetProperties()
            .Where(p => p.PropertyType == typeof(string) && p.GetIndexParameters().Length == 0)
            .Select(p => p.Name)
            .Order(StringComparer.Ordinal);
        Assert.Equal(Palette.RoleNames.Order(StringComparer.Ordinal), properties);
    }

    [Theory]
    [MemberData(nameof(Modes))]
    public void EveryRole_IsAValidOpaqueHexColour(string mode)
    {
        foreach (var role in Palette.RoleNames)
            Assert.InRange(Wcag.RelativeLuminance(Of(mode)[role]), 0, 1);
    }

    [Fact]
    public void ThePairs_NameTheStatesTheStylesDraw()
    {
        var names = Palette.TextRolePairs.Select(p => p.Name).ToHashSet();
        Assert.Contains("Text on Surface", names); // tab headers, combo box face, buttons, column headers
        Assert.Contains("HoverText on Hover", names); // mouse-over
        Assert.Contains("HoverText on Pressed", names); // pressed and open
        Assert.Contains("SelectionText on Selection", names); // highlighted item, chosen row
        Assert.Contains("DisabledText on Surface", names); // disabled tab, combo box, button
        Assert.Contains("DisabledText on Background", names); // disabled check box and list item
        Assert.Contains("Text on Background", names); // selected tab, drop-down list, text boxes
        Assert.Contains("AccentText on Accent", names); // primary button
    }

    [Fact]
    public void TheIndexer_RejectsAnUnknownRole() =>
        Assert.Throws<ArgumentException>(() => Palette.Light["Purple"]);

    [Fact]
    public void Contrast_MatchesWcagForBlackOnWhite() =>
        Assert.Equal(21, Palette.Contrast("#000000", "#FFFFFF"), 3);
}

public class SettingsTests
{
    [Fact]
    public void SaveThenLoad_KeepsEveryValue()
    {
        var path = Path.Combine(Path.GetTempPath(), $"sf-settings-{Guid.NewGuid():N}", "settings.json");
        try
        {
            var s = new AppSettings { ProjectFilter = "acme", TranscriptOn = true, KeepInTray = false, Window = new WindowPlacement(1, 2, 800, 600, false) };
            s.Save(path);
            Assert.Equal(s, AppSettings.Load(path));
        }
        finally
        {
            Directory.Delete(Path.GetDirectoryName(path)!, recursive: true);
        }
    }

    [Fact]
    public void Load_ABrokenOrMissingFileGivesTheDefaults()
    {
        var path = Path.Combine(Path.GetTempPath(), $"sf-broken-{Guid.NewGuid():N}.json");
        Assert.True(AppSettings.Load(path).KeepInTray);
        File.WriteAllText(path, "{ not json");
        try
        {
            Assert.Equal(new AppSettings(), AppSettings.Load(path));
        }
        finally
        {
            File.Delete(path);
        }
    }

    [Fact]
    public void Load_AcceptsCommentsAndTrailingCommas()
    {
        var path = Path.Combine(Path.GetTempPath(), $"sf-comments-{Guid.NewGuid():N}.json");
        File.WriteAllText(path, "{ // mine\n \"TranscriptOn\": true, }");
        try
        {
            Assert.True(AppSettings.Load(path).TranscriptOn);
        }
        finally
        {
            File.Delete(path);
        }
    }
}
