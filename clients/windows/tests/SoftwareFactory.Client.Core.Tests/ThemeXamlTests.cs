using System.Text.RegularExpressions;
using System.Xml.Linq;
using SoftwareFactory.Client.Core.Theming;

namespace SoftwareFactory.Client.Core.Tests;

/// <summary>
/// Finds colours written in XAML. The palette is the only place a colour may be written, so every
/// brush-valued attribute in the app's XAML must bind to a resource (<c>{DynamicResource ...}</c>,
/// <c>{TemplateBinding ...}</c>) or be Transparent (a hit-test surface, not a colour a person sees).
/// </summary>
public static partial class XamlColours
{
    private static readonly string[] BrushSuffixes = ["Brush", "Background", "Foreground", "Fill", "Stroke", "Color"];

    [GeneratedRegex(@"^#[0-9A-Fa-f]{3,8}$")]
    private static partial Regex HexLiteral();

    [GeneratedRegex(@"Brush\.(\w+)")]
    private static partial Regex BrushReference();

    /// <summary>Every literal colour in the document, as <c>element property=value</c> lines; empty when it is clean.</summary>
    public static List<string> Literals(XDocument xaml)
    {
        var found = new List<string>();
        foreach (var element in xaml.Descendants())
        {
            var isSetter = element.Name.LocalName == "Setter";
            var setterProperty = element.Attribute("Property")?.Value ?? "";
            foreach (var attribute in element.Attributes())
            {
                var name = attribute.Name.LocalName;
                var value = attribute.Value;
                var isBrushValue = isSetter ? name == "Value" && IsBrushName(setterProperty) : IsBrushName(name);
                var bad = HexLiteral().IsMatch(value)
                    || (isBrushValue && !value.StartsWith('{') && value != "Transparent");
                if (bad) found.Add($"{element.Name.LocalName} {(isSetter ? setterProperty : name)}=\"{value}\"");
            }
        }
        return found;
    }

    /// <summary>The names after <c>Brush.</c> that the document refers to, such as <c>Surface</c>.</summary>
    public static HashSet<string> BrushRoles(string xamlText) =>
        BrushReference().Matches(xamlText).Select(m => m.Groups[1].Value).ToHashSet();

    private static bool IsBrushName(string property) => BrushSuffixes.Any(property.EndsWith);
}

public class ThemeXamlTests
{
    private static readonly string AppDirectory = FindAppDirectory();

    private static string FindAppDirectory()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            var candidate = Path.Combine(dir.FullName, "src", "SoftwareFactory.Client.App");
            if (File.Exists(Path.Combine(candidate, "App.xaml"))) return candidate;
        }
        throw new DirectoryNotFoundException("src/SoftwareFactory.Client.App/App.xaml was not found above the test folder.");
    }

    public static TheoryData<string> XamlFiles => ["App.xaml", "MainWindow.xaml"];

    private static string Text(string file) => File.ReadAllText(Path.Combine(AppDirectory, file));

    [Theory]
    [MemberData(nameof(XamlFiles))]
    public void TheXaml_WritesNoColourOutsideThePalette(string file) =>
        Assert.Empty(XamlColours.Literals(XDocument.Parse(Text(file))));

    [Theory]
    [MemberData(nameof(XamlFiles))]
    public void TheXaml_UsesNoSystemColoursThatTheTemplatesWouldNeedToMatch(string file) =>
        Assert.DoesNotContain("SystemColors", Text(file), StringComparison.Ordinal);

    [Fact]
    public void AppXaml_DeclaresOneBrushPerPaletteRole()
    {
        var keys = XDocument.Parse(Text("App.xaml")).Descendants()
            .Select(e => e.Attributes().FirstOrDefault(a => a.Name.LocalName == "Key" && a.Name.NamespaceName.EndsWith("/xaml", StringComparison.Ordinal))?.Value)
            .Where(k => k is not null && k.StartsWith("Brush.", StringComparison.Ordinal))
            .Select(k => k!["Brush.".Length..])
            .Order(StringComparer.Ordinal);
        Assert.Equal(Palette.RoleNames.Order(StringComparer.Ordinal), keys);
    }

    [Theory]
    [MemberData(nameof(XamlFiles))]
    public void TheXaml_UsesOnlyBrushesThePaletteDefines(string file) =>
        Assert.All(XamlColours.BrushRoles(Text(file)), r => Assert.Contains(r, Palette.RoleNames));

    [Fact]
    public void EveryPaletteBrush_IsUsedBySomeStyle()
    {
        var used = XamlColours.BrushRoles(Text("App.xaml")).Concat(XamlColours.BrushRoles(Text("MainWindow.xaml"))).ToHashSet();
        Assert.All(Palette.RoleNames, r => Assert.Contains(r, used));
    }

    [Theory]
    [InlineData("TabItem")]
    [InlineData("ComboBox")]
    [InlineData("ComboBoxItem")]
    [InlineData("Button")]
    [InlineData("CheckBox")]
    [InlineData("TextBox")]
    [InlineData("ListBox")]
    [InlineData("ListBoxItem")]
    [InlineData("DataGrid")]
    [InlineData("DataGridColumnHeader")]
    [InlineData("DataGridCell")]
    [InlineData("ScrollBar")]
    [InlineData("ScrollViewer")]
    [InlineData("ToolTip")]
    [InlineData("TabControl")]
    [InlineData("GridSplitter")]
    public void EveryControlTheWindowShows_HasAThemedStyle(string control)
    {
        var styles = XDocument.Parse(Text("App.xaml")).Descendants()
            .Where(e => e.Name.LocalName == "Style" && e.Attribute("TargetType")?.Value == control && e.Attribute(XName.Get("Key", "http://schemas.microsoft.com/winfx/2006/xaml")) is null);
        Assert.Single(styles);
    }

    private static IEnumerable<XElement> Elements(string file, string name) =>
        XDocument.Parse(Text(file)).Descendants().Where(e => e.Name.LocalName == name);

    [Fact]
    public void EveryDataGrid_LetsThePersonResizeEveryColumn()
    {
        var grids = Elements("MainWindow.xaml", "DataGrid").ToList();
        Assert.NotEmpty(grids);
        Assert.All(grids, g => Assert.NotEqual("False", g.Attribute("CanUserResizeColumns")?.Value));
        var columns = Elements("MainWindow.xaml", "DataGridTextColumn").ToList();
        Assert.NotEmpty(columns);
        Assert.All(columns, c =>
        {
            Assert.NotEqual("False", c.Attribute("CanUserResize")?.Value);
            Assert.True(double.Parse(c.Attribute("MinWidth")?.Value ?? "0", System.Globalization.CultureInfo.InvariantCulture) > 0, $"{c.Attribute("Header")?.Value} has no MinWidth");
        });
    }

    [Fact]
    public void TheWindow_SplitsInboxFromDecisionAndTabsFromTheSidePane_WithKeyboardReachableSplitters()
    {
        var splitters = Elements("MainWindow.xaml", "GridSplitter").ToList();
        var names = splitters.Select(s => s.Attribute(XName.Get("Name", "http://schemas.microsoft.com/winfx/2006/xaml/presentation"))?.Value
            ?? s.Attributes().First(a => a.Name.LocalName == "AutomationProperties.Name").Value).ToList();
        Assert.Equal(3, splitters.Count);
        Assert.Equal(2, splitters.Count(s => s.Attribute("ResizeDirection")?.Value == "Rows"));
        Assert.Equal(1, splitters.Count(s => s.Attribute("ResizeDirection")?.Value == "Columns"));
        Assert.All(names, n => Assert.False(string.IsNullOrWhiteSpace(n)));
        Assert.All(splitters, s => Assert.NotEqual("False", s.Attribute("Focusable")?.Value));

        var appStyle = Elements("App.xaml", "Style").Single(e => e.Attribute("TargetType")?.Value == "GridSplitter" && e.Attribute(XName.Get("Key", "http://schemas.microsoft.com/winfx/2006/xaml")) is null);
        var setters = appStyle.Elements().ToDictionary(e => e.Attribute("Property")!.Value, e => e.Attribute("Value")?.Value);
        Assert.Equal("True", setters["Focusable"]);
        Assert.True(int.Parse(setters["KeyboardIncrement"]!, System.Globalization.CultureInfo.InvariantCulture) > 0);
    }

    [Fact]
    public void EveryResizablePane_HasAMinimumSoItCanNotBeDraggedToNothing()
    {
        var defs = Elements("MainWindow.xaml", "ColumnDefinition").Concat(Elements("MainWindow.xaml", "RowDefinition"))
            .Where(d => d.Attribute("Width")?.Value.Contains("Binding", StringComparison.Ordinal) == true
                || d.Attribute("Height")?.Value.Contains("Binding", StringComparison.Ordinal) == true
                || d.Attribute("Width")?.Value == "*" || d.Attribute("Height")?.Value == "*")
            .ToList();
        Assert.Equal(6, defs.Count);
        Assert.All(defs, d => Assert.True(d.Attribute("MinWidth") is not null || d.Attribute("MinHeight") is not null));
    }

    [Theory]
    [InlineData("<Button Background=\"#FFFFFF\" />")]
    [InlineData("<Border BorderBrush=\"Gray\" />")]
    [InlineData("<Setter Property=\"Foreground\" Value=\"White\" />")]
    [InlineData("<SolidColorBrush Color=\"Red\" />")]
    [InlineData("<Label Content=\"#FF00FF\" />")]
    public void TheScanner_FindsAColourWrittenInXaml(string xaml) =>
        Assert.Single(XamlColours.Literals(XDocument.Parse(xaml)));

    [Theory]
    [InlineData("<Button Background=\"{DynamicResource Brush.Surface}\" />")]
    [InlineData("<Border Background=\"Transparent\" />")]
    [InlineData("<Setter Property=\"Foreground\" Value=\"{DynamicResource Brush.Text}\" />")]
    [InlineData("<Setter Property=\"Padding\" Value=\"10,4\" />")]
    [InlineData("<Rectangle Fill=\"{TemplateBinding Foreground}\" />")]
    public void TheScanner_AcceptsBindingsAndNonColours(string xaml) =>
        Assert.Empty(XamlColours.Literals(XDocument.Parse(xaml)));
}
