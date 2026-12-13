using SoftwareFactory.Client.Core.Channel;

namespace SoftwareFactory.Client.Core.State;

/// <summary>Where the app stands with the engine as a whole, for the header.</summary>
public enum EngineConnection
{
    /// <summary>Looking for the engine index.</summary>
    Starting,
    /// <summary>The index was read.</summary>
    Running,
    /// <summary>No index: the engine isn't running; the app counts down to the next look.</summary>
    Away,
    /// <summary>The index failed a check; the app doesn't connect.</summary>
    Refused,
}

/// <summary>The engine's state for the header.</summary>
public sealed record EngineSnapshot(EngineConnection State, string? Detail, DateTimeOffset? RetryAt, int Attempt, bool EverRan);

/// <summary>
/// All projects in one window (FR-2): reads the engine index every 5 seconds, runs one
/// <see cref="ProjectSession"/> per project listed, marks a project that left the index
/// "stopped" and drops it after 60 seconds, and decides which new waiting items get a
/// notification (FR-17).
/// </summary>
public sealed class FactoryState : IAsyncDisposable
{
    /// <summary>How long a project that left the index keeps its rows.</summary>
    public static readonly TimeSpan StoppedKeep = TimeSpan.FromSeconds(60);

    private readonly IEngineIndexSource _index;
    private readonly IChannelOpener _opener;
    private readonly TimeProvider _time;
    private readonly SessionTimings _timings;
    private readonly TimeSpan _indexEvery;
    private readonly Dictionary<string, ProjectSession> _sessions = new(StringComparer.Ordinal);
    private readonly Dictionary<string, DateTimeOffset> _stoppedAt = new(StringComparer.Ordinal);
    private readonly NotificationTracker _notifications = new();
    private readonly Backoff _backoff = new();
    private readonly Lock _gate = new();
    private readonly CancellationTokenSource _stop = new();
    private Task? _loop;
    private int _disposed;
    private EngineSnapshot _engine = new(EngineConnection.Starting, null, null, 0, false);
    private string? _lastIndexProblem;

    /// <summary>Creates the state; <see cref="Start"/> begins reading the index.</summary>
    public FactoryState(IEngineIndexSource index, IChannelOpener opener, TimeProvider time, LogBook log, SessionTimings? timings = null, TimeSpan? indexEvery = null)
    {
        _index = index;
        _opener = opener;
        _time = time;
        Log = log;
        _timings = timings ?? SessionTimings.Default;
        _indexEvery = indexEvery ?? TimeSpan.FromSeconds(5);
    }

    /// <summary>The app's log (FR-8).</summary>
    public LogBook Log { get; }

    /// <summary>True while the Agents or Transcript tab is shown with the Transcript on: transcript reads become once a second (FR-7).</summary>
    public bool TranscriptFast { get; set; }

    /// <summary>Raised when anything shown changed, on a background thread.</summary>
    public event Action? Changed;

    /// <summary>Raised once for each new thing waiting on the owner (FR-17), on a background thread.</summary>
    public event Action<Waiting>? WaitingAppeared;

    /// <summary>The engine's state.</summary>
    public EngineSnapshot Engine
    {
        get { lock (_gate) return _engine; }
    }

    /// <summary>The projects, by name.</summary>
    public IReadOnlyList<ProjectSession> Projects
    {
        get { lock (_gate) return [.. _sessions.Values.OrderBy(s => s.Name, StringComparer.OrdinalIgnoreCase)]; }
    }

    /// <summary>One project by name, or null.</summary>
    public ProjectSession? Project(string name)
    {
        lock (_gate) return _sessions.GetValueOrDefault(name);
    }

    /// <summary>Starts reading the index.</summary>
    public void Start() => _loop ??= Task.Run(() => RunAsync(_stop.Token));

    /// <summary>Reads everything again now (F5).</summary>
    public void RefreshNow()
    {
        foreach (var p in Projects) p.Poke();
    }

    private async Task RunAsync(CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            TimeSpan wait;
            try
            {
                var index = _index.Read();
                if (index is null)
                {
                    wait = _backoff.Next();
                    var everRan = Engine.EverRan;
                    if (Engine.State != EngineConnection.Away)
                        Log.Add(string.Empty, everRan ? "Lost the connection to the engine. Reconnecting until it is back." : "The engine isn't running. Waiting for it to start.");
                    SetEngine(new EngineSnapshot(EngineConnection.Away, null, _time.GetUtcNow() + wait, _backoff.Attempt, everRan));
                }
                else
                {
                    if (Engine.State is EngineConnection.Away && Engine.EverRan) Log.Add(string.Empty, "The engine is back.");
                    _backoff.Reset();
                    _lastIndexProblem = null;
                    SetEngine(new EngineSnapshot(EngineConnection.Running, null, null, 0, true));
                    await ApplyAsync(index).ConfigureAwait(false);
                    wait = _indexEvery;
                }
            }
            catch (Exception e) when (e is ChannelCheckException or BadResponseException or IOException or UnauthorizedAccessException)
            {
                wait = _backoff.Next();
                if (_lastIndexProblem != e.Message) Log.Add(string.Empty, $"The engine index can't be used: {e.Message}");
                _lastIndexProblem = e.Message;
                SetEngine(new EngineSnapshot(EngineConnection.Refused, e.Message, _time.GetUtcNow() + wait, _backoff.Attempt, Engine.EverRan));
            }
            await DropStoppedAsync().ConfigureAwait(false);
            try
            {
                await Task.Delay(wait, _time, stop).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                return;
            }
        }
    }

    private async Task ApplyAsync(EngineIndex index)
    {
        var listed = index.Projects.ToDictionary(p => p.Name, StringComparer.Ordinal);
        var toStop = new List<ProjectSession>();
        lock (_gate)
        {
            foreach (var p in index.Projects)
            {
                if (_sessions.TryGetValue(p.Name, out var s) && !_stoppedAt.ContainsKey(p.Name))
                {
                    s.Retarget(p, index.Pid);
                    continue;
                }
                if (s is not null)
                {
                    // Came back within the 60 seconds: a fresh session replaces the stopped one.
                    _stoppedAt.Remove(p.Name);
                    _sessions.Remove(p.Name);
                }
                var session = new ProjectSession(p, index.Pid, _opener, _time, Log, _timings, () => TranscriptFast);
                session.Changed += OnProjectChanged;
                _sessions[p.Name] = session;
                Log.Add(p.Name, "Found in the engine index.");
                session.Start();
            }
            foreach (var (name, s) in _sessions)
            {
                if (listed.ContainsKey(name) || _stoppedAt.ContainsKey(name)) continue;
                _stoppedAt[name] = _time.GetUtcNow();
                toStop.Add(s);
            }
        }
        foreach (var s in toStop)
        {
            Log.Add(s.Name, "Left the engine index: stopped.");
            _notifications.Forget(s.Name);
            await s.StopAsync().ConfigureAwait(false);
        }
        Changed?.Invoke();
    }

    private async Task DropStoppedAsync()
    {
        var now = _time.GetUtcNow();
        var drop = new List<string>();
        lock (_gate)
        {
            foreach (var (name, at) in _stoppedAt)
            {
                if (now - at < StoppedKeep) continue;
                drop.Add(name);
            }
            foreach (var name in drop)
            {
                _stoppedAt.Remove(name);
                _sessions.Remove(name);
            }
        }
        if (drop.Count > 0) Changed?.Invoke();
        await Task.CompletedTask.ConfigureAwait(false);
    }

    private void OnProjectChanged(ProjectSession s)
    {
        var snap = s.Snapshot;
        if (snap.State is ProjectConnection.Connected or ProjectConnection.Held && !snap.Stale && snap.InboxRead)
        {
            List<Waiting> fresh;
            lock (_gate) fresh = [.. _notifications.Observe(s.Name, WaitingOf(snap))];
            foreach (var w in fresh) WaitingAppeared?.Invoke(w);
        }
        Changed?.Invoke();
    }

    /// <summary>What waits on the owner in a project: blocking inbox items and features whose analyst waits for an answer.</summary>
    public static IEnumerable<Waiting> WaitingOf(ProjectSnapshot snap)
    {
        ArgumentNullException.ThrowIfNull(snap);
        foreach (var i in snap.Inbox.Where(i => i.Blocking)) yield return new Waiting(snap.Name, i.Kind, i.Id, i.Title);
        foreach (var f in snap.Status?.Features ?? [])
            if (f.Activity == "waiting_for_owner") yield return new Waiting(snap.Name, "question", f.Id, "An interview question waits for your answer");
    }

    private void SetEngine(EngineSnapshot e)
    {
        lock (_gate) _engine = e;
        Changed?.Invoke();
    }

    /// <summary>Closes every console session (FR-14) and stops.</summary>
    public async ValueTask DisposeAsync()
    {
        if (Interlocked.Exchange(ref _disposed, 1) == 1) return;
        await _stop.CancelAsync().ConfigureAwait(false);
        if (_loop is not null)
        {
            try { await _loop.ConfigureAwait(false); } catch (OperationCanceledException) { }
        }
        foreach (var s in Projects) await s.DisposeAsync().ConfigureAwait(false);
        _stop.Dispose();
    }
}
