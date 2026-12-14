using System.Windows;
using System.Windows.Controls;
using SoftwareFactory.Client.Core.Settings;

namespace SoftwareFactory.Client.App;

/// <summary>
/// Gives each DataGrid column a stable id (<c>local:ColumnLayout.Id="inbox.title"</c>) and moves the
/// widths between the grids and the settings file. The id, not the header text, is the key, so
/// renaming a header never loses a saved width (F-030 FR-13).
/// </summary>
public static class ColumnLayout
{
    /// <summary>The column's stable id, unique across the window, such as <c>inbox.title</c>.</summary>
    public static readonly DependencyProperty IdProperty =
        DependencyProperty.RegisterAttached("Id", typeof(string), typeof(ColumnLayout), new PropertyMetadata(null));

    public static string? GetId(DependencyObject column) => (string?)column.GetValue(IdProperty);

    public static void SetId(DependencyObject column, string? value) => column.SetValue(IdProperty, value);

    /// <summary>
    /// Sets every column under <paramref name="root"/> that has a saved width; others keep their XAML width.
    /// </summary>
    /// <example><c>Apply(window, new Dictionary&lt;string, SizeSetting&gt; { ["inbox.title"] = new(400, false) })</c> makes the Inbox Title column 400 pixels wide.</example>
    public static void Apply(DependencyObject root, IReadOnlyDictionary<string, SizeSetting>? widths)
    {
        if (widths is null) return;
        foreach (var column in Columns(root))
        {
            if (GetId(column) is { } id && widths.TryGetValue(id, out var w) && w.Sanitized(AppSettings.MinColumnPixels) is { } s)
                column.Width = new DataGridLength(s.Value, s.Star ? DataGridLengthUnitType.Star : DataGridLengthUnitType.Pixel);
        }
    }

    /// <summary>The widths of every identified column under <paramref name="root"/>, as the user last left them.</summary>
    public static Dictionary<string, SizeSetting> Capture(DependencyObject root)
    {
        var result = new Dictionary<string, SizeSetting>();
        foreach (var column in Columns(root))
        {
            if (GetId(column) is not { } id) continue;
            var w = column.Width;
            if (w.UnitType == DataGridLengthUnitType.Star) result[id] = new SizeSetting(w.Value, true);
            else if (w.UnitType == DataGridLengthUnitType.Pixel) result[id] = new SizeSetting(w.Value, false);
            else if (column.ActualWidth > 0) result[id] = new SizeSetting(column.ActualWidth, false);
        }
        return result;
    }

    private static IEnumerable<DataGridColumn> Columns(DependencyObject root)
    {
        if (root is DataGrid grid)
            foreach (var column in grid.Columns) yield return column;
        foreach (var child in LogicalTreeHelper.GetChildren(root).OfType<DependencyObject>())
            foreach (var column in Columns(child)) yield return column;
    }
}
