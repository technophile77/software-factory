using System.Text.Json;
using System.Text.Json.Serialization;

namespace SoftwareFactory.Client.Core.Settings;

/// <summary>Where the window was, as device-independent pixels.</summary>
public sealed record WindowPlacement(double Left, double Top, double Width, double Height, bool Maximized);

/// <summary>
/// The only file the app writes (FR-13, SR-3): <c>%APPDATA%\SoftwareFactory\settings.json</c>.
/// It holds layout and choices, never item text, sessions or transcripts.
/// </summary>
public sealed record AppSettings
{
    /// <summary>The project filter: null for all projects.</summary>
    public string? ProjectFilter { get; init; }

    /// <summary>Whether the Transcript tab is shown.</summary>
    public bool TranscriptOn { get; init; }

    /// <summary>Whether closing the window keeps the app in the tray (FR-14), on by default.</summary>
    public bool KeepInTray { get; init; } = true;

    /// <summary>The engine folder, when the engine runs with <c>--home</c>; null for the engine's default.</summary>
    public string? EngineHome { get; init; }

    /// <summary>The window's last position and size.</summary>
    public WindowPlacement? Window { get; init; }

    /// <summary>The splitter-set pane sizes; null when none was ever saved (older files).</summary>
    public PaneSizes? Panes { get; init; }

    /// <summary>
    /// DataGrid column widths by stable id (for example <c>inbox.title</c>), never by header text;
    /// null when none was ever saved (older files).
    /// </summary>
    public Dictionary<string, SizeSetting>? ColumnWidths { get; init; }

    /// <summary>Smallest width a column may be restored to; the grids' <c>MinWidth</c>.</summary>
    public const double MinColumnPixels = 50;

    /// <summary>
    /// The same settings with unusable pane sizes and column widths dropped (so the defaults apply) and
    /// the rest clamped. <see cref="Load"/> applies it, so a hand-edited file never breaks the layout.
    /// </summary>
    public AppSettings Sanitized() => this with
    {
        Panes = Panes?.Sanitized(),
        ColumnWidths = ColumnWidths?
            .Where(c => !string.IsNullOrWhiteSpace(c.Key) && c.Value is not null)
            .Select(c => (c.Key, Size: c.Value.Sanitized(MinColumnPixels)))
            .Where(c => c.Size is not null)
            .ToDictionary(c => c.Key, c => c.Size!),
    };

    private static readonly JsonSerializerOptions Json = new()
    {
        WriteIndented = true,
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    /// <summary>The default file, or <c>SOFTWARE_FACTORY_APP_SETTINGS</c> when set (to try settings without touching your own).</summary>
    public static string DefaultPath() =>
        Environment.GetEnvironmentVariable("SOFTWARE_FACTORY_APP_SETTINGS") is { Length: > 0 } p
            ? p
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "SoftwareFactory", "settings.json");

    /// <summary>Reads the file; a missing or broken file gives the defaults, so a bad edit never stops the app.</summary>
    public static AppSettings Load(string path)
    {
        try
        {
            if (!File.Exists(path)) return new AppSettings();
            return JsonSerializer.Deserialize<AppSettings>(File.ReadAllText(path), Json)?.Sanitized() ?? new AppSettings();
        }
        catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException)
        {
            return new AppSettings();
        }
    }

    /// <summary>Writes the file through a temporary file, so a crash never leaves half a file.</summary>
    public void Save(string path)
    {
        ArgumentNullException.ThrowIfNull(path);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var tmp = path + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(this, Json));
        File.Move(tmp, path, overwrite: true);
    }
}
