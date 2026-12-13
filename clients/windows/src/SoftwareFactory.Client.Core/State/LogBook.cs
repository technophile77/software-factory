namespace SoftwareFactory.Client.Core.State;

/// <summary>One line of the app's own log (FR-8).</summary>
public sealed record LogLine(DateTimeOffset At, string Project, string Text);

/// <summary>The Log tab's lines: the last 1000, in memory only (FR-8, SR-3).</summary>
public sealed class LogBook(TimeProvider time)
{
    /// <summary>How many lines are kept.</summary>
    public const int Capacity = 1000;

    private readonly LinkedList<LogLine> _lines = new();
    private readonly Lock _gate = new();

    /// <summary>Raised after a line is added, on the adding thread.</summary>
    public event Action<LogLine>? Added;

    /// <summary>Adds a line in the app's own words; <paramref name="project"/> is a checked name or empty.</summary>
    public void Add(string project, string text)
    {
        var line = new LogLine(time.GetLocalNow(), project, text);
        lock (_gate)
        {
            _lines.AddLast(line);
            while (_lines.Count > Capacity) _lines.RemoveFirst();
        }
        Added?.Invoke(line);
    }

    /// <summary>The lines, oldest first.</summary>
    public IReadOnlyList<LogLine> Snapshot()
    {
        lock (_gate) return [.. _lines];
    }
}
