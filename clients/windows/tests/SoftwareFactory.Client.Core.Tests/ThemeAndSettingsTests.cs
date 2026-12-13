using SoftwareFactory.Client.Core.Settings;
using SoftwareFactory.Client.Core.Theming;

namespace SoftwareFactory.Client.Core.Tests;

public class PaletteTests
{
    public static TheoryData<string> Modes => ["Light", "Dark"];

    private static Palette Of(string mode) => mode == "Light" ? Palette.Light : Palette.Dark;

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
