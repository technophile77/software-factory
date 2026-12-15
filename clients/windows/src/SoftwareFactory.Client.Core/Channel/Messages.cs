using System.Text.Json;
using System.Text.RegularExpressions;

namespace SoftwareFactory.Client.Core.Channel;

/// <summary>
/// One feature in <c>engine.status</c>. <paramref name="Project"/> is the engine's project name
/// the feature belongs to; the engine lists every running project's features on each channel,
/// and older engines omit it (null).
/// </summary>
public sealed record FeatureStatus(string Id, string Stage, int ActiveAgents, IReadOnlyList<string> WaitingOn, string? Activity, string? Project = null);

/// <summary><c>engine.status</c>: the engine's version and capabilities, the project's features, and a hold if any.</summary>
public sealed partial record EngineStatus(string Version, IReadOnlySet<string> Capabilities, long UptimeSeconds, IReadOnlyList<FeatureStatus> Features, string? HeldReason)
{
    /// <summary>
    /// The status with only the features of <paramref name="project"/>: the engine sends every
    /// running project's features on each project's channel, so without this each project would
    /// show the others' features. Features with no project (older engines) are kept.
    /// </summary>
    /// <example><c>status.ForProject("mesbot")</c> drops a feature tagged "factory-e2e-trial".</example>
    public EngineStatus ForProject(string project) =>
        this with { Features = Features.Where(f => f.Project is null || f.Project == project).ToList() };

    internal static EngineStatus Parse(JsonElement r)
    {
        Read.Obj(r, "status");
        var caps = Read.Array(r, "capabilities", optional: true)
            .Where(c => c.ValueKind == JsonValueKind.String && Capability().IsMatch(c.GetString()!))
            .Select(c => c.GetString()!).ToHashSet(StringComparer.Ordinal);
        var features = Read.Array(r, "features").Select(f =>
        {
            Read.Obj(f, "feature");
            return new FeatureStatus(
                Read.Id(f, "id"),
                Read.Has(f, "stage") ? Read.Text(f, "stage", singleLine: true) : string.Empty,
                (int)(Read.Has(f, "active_agents") ? Read.Int(f, "active_agents") : 0),
                Read.Array(f, "waiting_on", optional: true).Select(w => w.ValueKind == JsonValueKind.String && Read.IdPattern().IsMatch(w.GetString()!)
                    ? w.GetString()! : throw new BadResponseException("The engine sent an invalid waiting_on.")).ToList(),
                Read.Has(f, "activity") && f.GetProperty("activity").ValueKind == JsonValueKind.String ? f.GetProperty("activity").GetString() : null,
                Read.Has(f, "project") && f.GetProperty("project").ValueKind == JsonValueKind.String ? Read.Text(f, "project", singleLine: true) : null);
        }).ToList();
        string? held = null;
        if (Read.Has(r, "held")) held = Read.Text(Read.Obj(r.GetProperty("held"), "hold"), "reason", singleLine: true);
        return new EngineStatus(Read.Text(r, "version", singleLine: true), caps, Read.Has(r, "uptime_s") ? Read.Int(r, "uptime_s") : 0, features, held);
    }

    [GeneratedRegex("^[a-z][a-z0-9_]{0,31}$")]
    private static partial Regex Capability();
}

/// <summary>
/// A session's sign-in, checked as the contract requires before it is shown: GitHub's device
/// sign-in (channel v1.2), or, with the owner's codes set up, an authenticator code with
/// GitHub as the other option (channel v1.17, F-031 FR-4, FR-12).
/// </summary>
public sealed partial record SignIn(string UserCode, Uri? VerificationUri, DateTimeOffset? ExpiresAt, bool ByCode = false)
{
    /// <summary>The only address the app will open, and only on the owner's click (SR-1).</summary>
    public const string DeviceUri = "https://github.com/login/device";

    /// <summary>A code from the owner's authenticator app, or GitHub if the owner picks it.</summary>
    public static readonly SignIn Code = new(string.Empty, null, null, ByCode: true);

    internal static SignIn Parse(JsonElement a)
    {
        Read.Obj(a, "approval");
        if (Read.Has(a, "method") && Read.Field(a, "method").GetString() == "totp") return Code;
        var code = Read.Field(a, "user_code").GetString();
        var uri = Read.Field(a, "verification_uri").GetString();
        if (code is null || !UserCodePattern().IsMatch(code) || uri != DeviceUri)
            throw new BadResponseException("The engine sent a sign-in the app won't show.");
        return new SignIn(code, new Uri(DeviceUri), Read.Time(a, "expires_at"));
    }

    /// <summary>F-031 FR-1: what a typed code must be before it is sent.</summary>
    public static bool IsCode(string typed) => SixDigits().IsMatch(typed);

    [GeneratedRegex("^[A-Z0-9]{4}-[A-Z0-9]{4}$")]
    private static partial Regex UserCodePattern();

    [GeneratedRegex("^[0-9]{6}$")]
    private static partial Regex SixDigits();
}

/// <summary>A session from <c>inbox.open</c> or <c>interview.open</c>: approved unless <see cref="SignIn"/> is set.</summary>
public sealed record SessionOpened(string Session, SignIn? SignIn);

/// <summary>One row of <c>inbox.list</c>.</summary>
public sealed record InboxEntry(string Id, string Kind, string Title, string? Feature, string Priority, bool Blocking, long Rev, bool Review);

/// <summary>A named block of item text.</summary>
public sealed record Section(string Name, string Text);

/// <summary>An action the engine offers on an item: its wire id and the engine's label, cleaned.</summary>
public sealed record ItemAction(string Action, string Label);

/// <summary><c>inbox.show</c>: the whole item.</summary>
public sealed record InboxItem(string Id, long Rev, string Kind, IReadOnlyList<Section> Sections, IReadOnlyList<Section> Private, IReadOnlyList<ItemAction> Actions);

/// <summary>What <c>inbox.answer</c> or <c>inbox.confirm</c> returned.</summary>
public abstract record AnswerResult
{
    /// <summary>The answer was recorded.</summary>
    public sealed record Recorded : AnswerResult;
    /// <summary>The action needs a confirm code; <see cref="Words"/> are engine text.</summary>
    public sealed record Confirm(string Words, string Code, DateTimeOffset? ExpiresAt) : AnswerResult;
    /// <summary>Someone answered first; <see cref="By"/> is github, console, link or engine.</summary>
    public sealed record Already(string By, string? Action) : AnswerResult;
    /// <summary>The item changed since it was shown; nothing was recorded.</summary>
    public sealed record Changed(long Rev) : AnswerResult;
    /// <summary>The engine refused with one of its known reasons.</summary>
    public sealed record Refused(string Reason) : AnswerResult;
}

/// <summary>One agent session in <c>engine.transcript</c>.</summary>
public sealed record AgentRun(string Run, string Feature, string Role, DateTimeOffset? StartedAt, bool Ended, double? CostUsd);

/// <summary>One transcript line: an assistant message (<c>text</c>) or a tool name and target (<c>tool</c>).</summary>
public sealed record TranscriptEntry(long Seq, DateTimeOffset? At, string Run, string Feature, string Role, string Kind, string Text);

/// <summary><c>engine.transcript</c>.</summary>
public sealed record TranscriptPage(IReadOnlyList<AgentRun> Agents, IReadOnlyList<TranscriptEntry> Entries, long Next, long Skipped);

/// <summary>An interview item (Engine control channel v1.1 to v1.4), engine text cleaned.</summary>
public sealed record InterviewItem(
    string Id, long Revision, string Kind, string Status, string Text, string Why,
    string? Type, string? About, string? Suggested, IReadOnlyList<string> Options,
    IReadOnlyList<Section> Findings, IReadOnlyList<Section> Advice, IReadOnlyList<Section> Sources);

/// <summary><c>interview.reply</c>: the item's new status and, when there is one, the next item.</summary>
public sealed record ReplyResult(string Status, InterviewItem? Next);
