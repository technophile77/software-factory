namespace SoftwareFactory.Client.Core.State;

/// <summary>Something that waits on the owner and may get a notification (FR-17).</summary>
public sealed record Waiting(string Project, string Kind, string Id, string Title);

/// <summary>
/// Decides which waiting things get a Windows notification (FR-17): each once, when it
/// first appears. What a project shows on its first successful read is a baseline and is
/// never notified, so starting the app or reconnecting doesn't replay old items.
/// </summary>
public sealed class NotificationTracker
{
    private readonly Dictionary<string, HashSet<string>> _seen = new(StringComparer.Ordinal);

    /// <summary>
    /// Takes the project's current waiting things and returns those to notify. A
    /// project's first call only records what it has.
    /// </summary>
    public IReadOnlyList<Waiting> Observe(string project, IEnumerable<Waiting> current)
    {
        ArgumentNullException.ThrowIfNull(current);
        var now = current.ToList();
        if (!_seen.TryGetValue(project, out var seen))
        {
            _seen[project] = now.Select(Key).ToHashSet(StringComparer.Ordinal);
            return [];
        }
        var fresh = now.Where(w => seen.Add(Key(w))).ToList();
        return fresh;
    }

    /// <summary>Forgets a project that left the engine index, so it starts with a baseline if it comes back.</summary>
    public void Forget(string project) => _seen.Remove(project);

    private static string Key(Waiting w) => $"{w.Kind}\0{w.Id}";
}
