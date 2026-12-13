using System.Text.Json;
using System.Text.RegularExpressions;

namespace SoftwareFactory.Client.Core.Channel;

/// <summary>One project the engine serves, from the engine index.</summary>
public sealed record IndexedProject(string Name, string ConfigRepo, string Version, IReadOnlySet<string> Capabilities, string Channel, bool Held);

/// <summary>
/// The engine index, <c>&lt;engine home&gt;/run/engine.json</c> (<c>engine-index/1.0</c>, F-023 FR-12).
/// The file's own checks (owner-only, a plain file) are made by the caller before it is parsed.
/// </summary>
public sealed partial record EngineIndex(int Pid, IReadOnlyList<IndexedProject> Projects)
{
    /// <summary>The largest index the app reads.</summary>
    public const int MaxBytes = 1024 * 1024;

    /// <summary>
    /// The lowest channel version the app talks to. The engine reports 1.2 and lists what it serves newer in
    /// <c>capabilities</c>, so this is only a floor; <see cref="RequiredCapabilities"/> decides compatibility.
    /// </summary>
    public static readonly Version MinimumChannel = new(1, 2);

    /// <summary>
    /// The capabilities the app can't work without: <c>inbox</c> gates the console session and
    /// <c>inbox.*</c> calls it makes for every project. Others (<c>transcript</c>, <c>advisor</c>,
    /// <c>owner_codes</c>, ...) only enable optional features and stay optional.
    /// </summary>
    public static readonly IReadOnlyList<string> RequiredCapabilities = ["inbox"];

    /// <summary>Parses the index strictly: anything off the schema is a <see cref="BadResponseException"/>.</summary>
    public static EngineIndex Parse(ReadOnlySpan<byte> json)
    {
        if (json.Length > MaxBytes) throw new BadResponseException("The engine index is larger than the app reads.");
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(json.ToArray());
        }
        catch (JsonException)
        {
            throw new BadResponseException("The engine index isn't valid JSON.");
        }
        using (doc)
        {
            var r = Read.Obj(doc.RootElement, "engine index");
            if (!r.TryGetProperty("schema", out var s) || s.GetString() != "engine-index/1.0")
                throw new BadResponseException("The engine index has a schema the app doesn't know; update the app.");
            var pid = Read.Int(r, "pid", min: 1);
            var names = new HashSet<string>(StringComparer.Ordinal);
            var projects = Read.Array(r, "projects").Select(p =>
            {
                Read.Obj(p, "project");
                var name = Read.Id(p, "name", ProjectName());
                if (!names.Add(name)) throw new BadResponseException("The engine index names a project twice.");
                var channel = Read.Field(p, "channel").GetString() ?? throw new BadResponseException("The engine index has an invalid channel.");
                return new IndexedProject(
                    name,
                    Read.Text(p, "config_repo", singleLine: true),
                    Read.Text(p, "version", singleLine: true),
                    Read.Array(p, "capabilities").Where(c => c.ValueKind == JsonValueKind.String).Select(c => c.GetString()!).ToHashSet(StringComparer.Ordinal),
                    channel,
                    Read.Bool(p, "held"));
            }).ToList();
            return new EngineIndex((int)pid, projects);
        }
    }

    /// <summary>
    /// Why the app can't use an engine, or null when it can: a channel version below <see cref="MinimumChannel"/>
    /// or a missing <see cref="RequiredCapabilities"/> entry. The text names the engine's version and what is
    /// missing, e.g. <c>The engine serves channel v1.2 but lacks inbox. Update the engine.</c>
    /// </summary>
    public static string? Incompatibility(string version, IReadOnlySet<string> capabilities)
    {
        var missing = RequiredCapabilities.Where(c => !capabilities.Contains(c)).ToList();
        var tooOld = !System.Version.TryParse(version, out var v) || v < MinimumChannel;
        if (!tooOld && missing.Count == 0) return null;
        var lacks = tooOld ? $"is older than v{MinimumChannel}" : $"lacks {string.Join(", ", missing)}";
        return $"The engine serves channel v{version} but {lacks}. Update the engine.";
    }

    // Project names as the manifest allows them; they are shown in rows and notifications.
    [GeneratedRegex("^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$")]
    private static partial Regex ProjectName();
}

/// <summary>Opens a checked stream to a project's channel: a local pipe whose server is the owner and whose pid is the index's (SR-2).</summary>
public interface IChannelOpener
{
    /// <summary>Connects to <paramref name="channel"/>; throws <see cref="EngineAwayException"/> when nothing listens, or a <see cref="ChannelCheckException"/> when a check fails.</summary>
    Task<Stream> OpenAsync(string channel, int expectedPid, CancellationToken cancel);
}

/// <summary>Reads the engine index after its file checks.</summary>
public interface IEngineIndexSource
{
    /// <summary>Where the index is read from, for the owner's messages.</summary>
    string Location { get; }

    /// <summary>The index, or null when there is none (the engine isn't running). Throws <see cref="ChannelCheckException"/> when a check fails.</summary>
    EngineIndex? Read();
}

/// <summary>A security check on the index or a channel failed; the app does not connect (SR-2).</summary>
public sealed class ChannelCheckException(string message) : Exception(message);
