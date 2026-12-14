using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using SoftwareFactory.Client.App;
using SoftwareFactory.Client.Core.Theming;

namespace SoftwareFactory.Client.Windows.Tests;

/// <summary>
/// Loads App.xaml for real and checks that the controls the window shows get their colours from the
/// palette through their own templates, so a stock light template can not come back unnoticed.
/// </summary>
public class ThemeTemplateTests
{
    private static Color ColourOf(string hex) => (Color)ColorConverter.ConvertFromString(hex);

    private static Color FaceOf(DependencyObject root)
    {
        var border = FirstBorder(root) ?? throw new InvalidOperationException($"{root.GetType().Name} has no Border in its template.");
        return ((SolidColorBrush)border.Background).Color;
    }

    private static Border? FirstBorder(DependencyObject parent)
    {
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(parent); i++)
        {
            var child = VisualTreeHelper.GetChild(parent, i);
            if (child is Border b) return b;
            if (FirstBorder(child) is { } found) return found;
        }
        return null;
    }

    private static Color TextOf(Control c) => ((SolidColorBrush)c.Foreground).Color;

    private static void RunOnStaThread(Action work)
    {
        Exception? failure = null;
        var thread = new Thread(() =>
        {
            try { work(); }
            catch (Exception e) { failure = e; }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        thread.Join();
        if (failure is not null) System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(failure).Throw();
    }

    private static void Layout(FrameworkElement root)
    {
        root.Measure(new Size(800, 600));
        root.Arrange(new Rect(0, 0, 800, 600));
        root.UpdateLayout();
    }

    [Fact]
    public void TheStyledControls_TakeTheirColoursFromThePaletteInBothThemes()
    {
        RunOnStaThread(() =>
        {
            var app = new SoftwareFactory.Client.App.App();
            app.InitializeComponent();
            using var theme = new ThemeService(app);
            foreach (var p in new[] { Palette.Light, Palette.Dark })
            {
                theme.Apply(p);

                var tabs = new TabControl
                {
                    SelectedIndex = 0,
                    Items = { new TabItem { Header = "Status" }, new TabItem { Header = "Inbox" }, new TabItem { Header = "Off", IsEnabled = false } },
                };
                var combo = new ComboBox { ItemsSource = new List<string> { "all", "acme" }, SelectedIndex = 0 };
                var disabledCombo = new ComboBox { ItemsSource = new List<string> { "all" }, SelectedIndex = 0, IsEnabled = false };
                var button = new Button { Content = "Close" };
                var disabledButton = new Button { Content = "Close", IsEnabled = false };
                var primary = new Button { Content = "Send", Style = (Style)app.FindResource("Button.Primary") };
                var check = new CheckBox { Content = "Transcript", IsChecked = true };
                var list = new ListBox { ItemsSource = new List<string> { "a", "b" } };
                var grid = new DataGrid { ItemsSource = new List<string> { "row" } };
                grid.Columns.Add(new DataGridTextColumn { Header = "Project", Binding = new System.Windows.Data.Binding(".") });
                var scroll = new ScrollViewer { Content = new TextBlock { Text = "x" }, VerticalScrollBarVisibility = ScrollBarVisibility.Visible };
                var tip = new ToolTip { Content = "Ctrl+T" };
                var panel = new StackPanel();
                foreach (var e in new UIElement[] { tabs, combo, disabledCombo, button, disabledButton, primary, check, list, grid, scroll })
                    panel.Children.Add(e);
                var window = new Window { Content = panel };
                Layout(panel);
                tip.ApplyTemplate();

                var selected = (TabItem)tabs.Items[0]!;
                var unselected = (TabItem)tabs.Items[1]!;
                var disabledTab = (TabItem)tabs.Items[2]!;
                Assert.Equal(ColourOf(p.Background), FaceOf(selected));
                Assert.Equal(ColourOf(p.Text), TextOf(selected));
                Assert.Equal(ColourOf(p.Surface), FaceOf(unselected));
                Assert.Equal(ColourOf(p.Text), TextOf(unselected));
                Assert.Equal(ColourOf(p.Surface), FaceOf(disabledTab));
                Assert.Equal(ColourOf(p.DisabledText), TextOf(disabledTab));

                Assert.Equal(ColourOf(p.Surface), FaceOf(combo));
                Assert.Equal(ColourOf(p.Text), TextOf(combo));
                Assert.Equal(ColourOf(p.Surface), FaceOf(disabledCombo));
                Assert.Equal(ColourOf(p.DisabledText), TextOf(disabledCombo));

                Assert.Equal(ColourOf(p.Surface), FaceOf(button));
                Assert.Equal(ColourOf(p.Text), TextOf(button));
                Assert.Equal(ColourOf(p.DisabledText), TextOf(disabledButton));
                Assert.Equal(ColourOf(p.Accent), FaceOf(primary));
                Assert.Equal(ColourOf(p.AccentText), TextOf(primary));

                Assert.Equal(ColourOf(p.Text), TextOf(check));
                Assert.Equal(ColourOf(p.Background), FaceOf(grid));
                Assert.NotNull(FirstBorder(scroll));
                Assert.Equal(ColourOf(p.Surface), ((SolidColorBrush)tip.Background).Color);
                Assert.Equal(ColourOf(p.Text), ((SolidColorBrush)tip.Foreground).Color);
                window.Content = null;
                CheckSplitter(p);
            }
        });
    }

    private static Color GripOf(GridSplitter splitter) =>
        ((SolidColorBrush)((System.Windows.Shapes.Rectangle)splitter.Template.FindName("Grip", splitter)).Fill).Color;

    /// <summary>A splitter between two columns is focusable, moves by key, and draws a Border grip on a Surface strip.</summary>
    private static void CheckSplitter(Palette p)
    {
        var splitter = new GridSplitter { Width = 6, ResizeDirection = GridResizeDirection.Columns };
        var grid = new Grid();
        grid.ColumnDefinitions.Add(new ColumnDefinition());
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition());
        Grid.SetColumn(splitter, 1);
        grid.Children.Add(splitter);
        var window = new Window { Content = grid };
        Layout(grid);

        Assert.True(splitter.Focusable);
        Assert.True(splitter.KeyboardIncrement > 0);
        Assert.Equal(ColourOf(p.Surface), ((SolidColorBrush)splitter.Background).Color);
        Assert.Equal(ColourOf(p.Border), GripOf(splitter));
        window.Content = null;
    }

    [Fact]
    public void HighContrast_TakesItsColoursFromTheSystem()
    {
        RunOnStaThread(() =>
        {
            var p = ThemeService.HighContrastPalette();
            Assert.Equal(ColourOf(p.Text), SystemColors.WindowTextColor);
            Assert.Equal(ColourOf(p.Background), SystemColors.WindowColor);
            Assert.Equal(ColourOf(p.Selection), SystemColors.HighlightColor);
            Assert.Equal(ColourOf(p.DisabledText), SystemColors.GrayTextColor);
        });
    }
}
