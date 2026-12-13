namespace SoftwareFactory.Client.App;

/// <summary>A Status row (FR-3).</summary>
public sealed record StatusRow(string Project, string Feature, string Stage, string Activity, int Agents);

/// <summary>An Inbox row (FR-4): an inbox item, or a feature whose analyst waits for an answer (<see cref="IsQuestion"/>).</summary>
public sealed record InboxRow(string Project, string Id, string Kind, string Title, string Feature, string Priority, bool Blocking, long Rev, bool IsQuestion)
{
    public string Key => $"{Project}\0{Id}";
    public string BlockingText => Blocking ? "Blocking" : string.Empty;
}

/// <summary>An Agents row (FR-6).</summary>
public sealed record AgentRow(string Project, string Run, string Feature, string Role, string RunTime, string Spend, string State)
{
    public string Key => $"{Project}\0{Run}";
}

/// <summary>A Transcript line (FR-7).</summary>
public sealed record TranscriptRow(string Time, string Kind, string Text);

/// <summary>A Log line (FR-8).</summary>
public sealed record LogRow(string Time, string Project, string Text);
