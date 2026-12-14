using System.Globalization;
using System.Windows;
using System.Windows.Data;

namespace SoftwareFactory.Client.App;

/// <summary>Visible when the value is missing: the decision pane's placeholder shows only while nothing is open.</summary>
public sealed class NullToVisible : IValueConverter
{
    public static readonly NullToVisible Instance = new();

    public object Convert(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        value is null ? Visibility.Visible : Visibility.Collapsed;

    public object ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

/// <summary>Visible when the value is set: the details pane shows only with an open item.</summary>
public sealed class NotNullToVisible : IValueConverter
{
    public static readonly NotNullToVisible Instance = new();

    public object Convert(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        value is null ? Visibility.Collapsed : Visibility.Visible;

    public object ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}
