using SoftwareFactory.Client.Core.Channel;

namespace SoftwareFactory.Client.Core.State;

/// <summary>Where a project's connection stands.</summary>
public enum ProjectConnection
{
    /// <summary>Not connected yet.</summary>
    Connecting,
    /// <summary>Connected, with an approved console session.</summary>
    Connected,
    /// <summary>The channel didn't answer; the session counts down to the next try.</summary>
    Away,
    /// <summary>The console session waits for the owner's GitHub sign-in.</summary>
    SignInNeeded,
    /// <summary>The project is held for a pinned-key change; only its hold item is served.</summary>
    Held,
    /// <summary>A check failed or the engine refused; the session tries again later.</summary>
    Refused,
    /// <summary>The project left the engine index.</summary>
    Stopped,
}

/// <summary>Everything the window shows for one project, as one immutable snapshot.</summary>
public sealed record ProjectSnapshot(
    string Name,
    ProjectConnection State,
    string? Detail,
    bool Stale,
    EngineStatus? Status,
    IReadOnlyList<InboxEntry> Inbox,
    IReadOnlyList<AgentRun> Agents,
    SignIn? SignIn,
    DateTimeOffset? RetryAt,
    int Attempt,
    bool CanShowAgents,
    bool InboxRead = false);

/// <summary>Timings, shortened by tests.</summary>
public sealed record SessionTimings(TimeSpan StatusEvery, TimeSpan TranscriptFast, TimeSpan TranscriptSlow, int ApprovalWaitSeconds)
{
    /// <summary>The spec's timings: status and inbox every 5 s, transcript once a second or every 5 s (FR-3, FR-7).</summary>
    public static readonly SessionTimings Default = new(TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(5), 120);
}

/// <summary>
/// One project's connection, console session and polling (FR-2 to FR-11): it connects,
/// opens a console session, reads status, inbox and transcript, and reconnects with the
/// F-021 FR-16 waits whenever the engine is away. It never resends an answer on its own.
/// </summary>
public sealed class ProjectSession : IAsyncDisposable
{
    /// <summary>Transcript lines kept per agent run, so a long run stays readable without growing without end.</summary>
    public const int TranscriptKeep = 2000;

    private readonly IChannelOpener _opener;
    private readonly TimeProvider _time;
    private readonly LogBook _log;
    private readonly SessionTimings _timings;
    private readonly Func<bool> _transcriptFast;
    private readonly CancellationTokenSource _stop = new();
    private readonly Lock _gate = new();
    private readonly Dictionary<string, List<TranscriptEntry>> _transcripts = new(StringComparer.Ordinal);
    private readonly Backoff _backoff = new();
    private Task? _loop;
    private int _disposed;
    private IndexedProject _target;
    private int _pid;
    private ProjectClient? _client;
    private string? _session;
    private PendingSignIn? _pending;
    private long? _transcriptAfter;
    private long _skipped;
    private bool _everConnected;
    private string? _lastActivityKey;
    private ProjectSnapshot _snapshot;
    private TaskCompletionSource _poke = new(TaskCreationOptions.RunContinuationsAsynchronously);

    /// <summary>Creates the session for <paramref name="target"/>; call <see cref="Start"/> to run it.</summary>
    public ProjectSession(IndexedProject target, int pid, IChannelOpener opener, TimeProvider time, LogBook log, SessionTimings timings, Func<bool> transcriptFast)
    {
        _target = target ?? throw new ArgumentNullException(nameof(target));
        _pid = pid;
        _opener = opener;
        _time = time;
        _log = log;
        _timings = timings;
        _transcriptFast = transcriptFast;
        _snapshot = new ProjectSnapshot(target.Name, ProjectConnection.Connecting, null, false, null, [], [], null, null, 0, false);
    }

    /// <summary>The project's name, as the engine index gives it.</summary>
    public string Name => _target.Name;

    /// <summary>The latest snapshot.</summary>
    public ProjectSnapshot Snapshot
    {
        get { lock (_gate) return _snapshot; }
    }

    /// <summary>Raised after the snapshot or the transcript changed, on a background thread.</summary>
    public event Action<ProjectSession>? Changed;

    /// <summary>Starts the connection loop.</summary>
    public void Start() => _loop ??= Task.Run(() => RunAsync(_stop.Token));

    /// <summary>The engine restarted or moved the channel: the next connection uses the new address.</summary>
    public void Retarget(IndexedProject target, int pid)
    {
        lock (_gate)
        {
            _target = target;
            _pid = pid;
        }
    }

    /// <summary>Reads again now instead of at the next tick (F5, or after an answer).</summary>
    public void Poke() => _poke.TrySetResult();

    /// <summary>The selected run's transcript lines, oldest first.</summary>
    public IReadOnlyList<TranscriptEntry> Transcript(string run)
    {
        lock (_gate) return _transcripts.TryGetValue(run, out var l) ? [.. l] : [];
    }

    /// <summary>Transcript entries the engine dropped before the app read them (F-024 FR-7).</summary>
    public long SkippedLines
    {
        get { lock (_gate) return _skipped; }
    }

    /// <summary>Marks the project stopped (it left the engine index) and ends its loop.</summary>
    public async Task StopAsync()
    {
        Update(s => s with { State = ProjectConnection.Stopped, Detail = "stopped", RetryAt = null });
        await DisposeAsync().ConfigureAwait(false);
    }

    // ---- Inbox and interview calls for the window --------------------------------------

    /// <summary><c>inbox.show</c> on the current console session.</summary>
    public Task<InboxItem> ShowAsync(string item, CancellationToken cancel = default) =>
        WithSession((c, s) => c.InboxShowAsync(s, item, cancel));

    /// <summary><c>inbox.sessionLog</c> on the current console session (F-032 FR-8).</summary>
    public Task<SessionLogPage> SessionLogAsync(string item, long offset, CancellationToken cancel = default) =>
        WithSession((c, s) => c.InboxSessionLogAsync(s, item, offset, cancel));

    /// <summary>Whether the engine serves kept session logs (capability <c>refusal_context</c>, F-032).</summary>
    public bool CanShowSessionLog => Snapshot.Status?.Capabilities.Contains("refusal_context") ?? false;

    /// <summary><c>inbox.answer</c>; keep <paramref name="replyId"/> to resend after a lost answer.</summary>
    public async Task<AnswerResult> AnswerAsync(string item, long rev, string action, string? note, string replyId, CancellationToken cancel = default)
    {
        var r = await WithSession((c, s) => c.InboxAnswerAsync(s, item, rev, action, note, replyId, cancel)).ConfigureAwait(false);
        _log.Add(Name, $"{item}: {Describe(r)}");
        Poke();
        return r;
    }

    /// <summary><c>inbox.confirm</c>.</summary>
    public async Task<AnswerResult> ConfirmAsync(string item, long rev, string code, CancellationToken cancel = default)
    {
        var r = await WithSession((c, s) => c.InboxConfirmAsync(s, item, rev, code, cancel)).ConfigureAwait(false);
        _log.Add(Name, $"{item}: {Describe(r)}");
        Poke();
        return r;
    }

    /// <summary>A console sign-in waiting for the owner's code; done with null once signed in, or with GitHub's sign-in once the owner picks it.</summary>
    private sealed record PendingSignIn(ProjectClient Client, string Session)
    {
        public TaskCompletionSource<SignIn?> Done { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    /// <summary>
    /// F-031 FR-12: sends the owner's code for this project's waiting sign-in. Returns null once
    /// signed in, otherwise the app's own words for why not. The code is never kept.
    /// </summary>
    public async Task<string?> SubmitCodeAsync(string typed, CancellationToken cancel = default)
    {
        PendingSignIn? p;
        lock (_gate) p = _pending;
        if (p is null) return "This project isn't waiting for a sign-in.";
        var code = new string((typed ?? string.Empty).Where(c => !char.IsWhiteSpace(c)).ToArray());
        if (!SignIn.IsCode(code)) return "A code is the 6 digits your authenticator app shows.";
        var failed = await SignInWords.SubmitAsync(() => p.Client.SubmitCodeAsync(p.Session, code, cancel)).ConfigureAwait(false);
        if (failed is null) p.Done.TrySetResult(null);
        return failed;
    }

    /// <summary>F-031 FR-4: the owner chose GitHub for this project's waiting sign-in.</summary>
    public async Task UseGitHubAsync(CancellationToken cancel = default)
    {
        PendingSignIn? p;
        lock (_gate) p = _pending;
        if (p is null) return;
        var gh = await p.Client.UseGitHubAsync(p.Session, cancel).ConfigureAwait(false);
        p.Done.TrySetResult(gh);
    }

    /// <summary>The client of the current connection, for an interview; throws when the engine is away.</summary>
    public ProjectClient Client
    {
        get
        {
            lock (_gate) return _client is { IsClosed: false } c ? c : throw new EngineAwayException("The engine isn't connected.");
        }
    }

    private async Task<T> WithSession<T>(Func<ProjectClient, string, Task<T>> call)
    {
        ProjectClient client;
        string session;
        lock (_gate)
        {
            if (_client is not { IsClosed: false } c || _session is null) throw new EngineAwayException("The engine isn't connected.");
            client = c;
            session = _session;
        }
        return await call(client, session).ConfigureAwait(false);
    }

    private static string Describe(AnswerResult r) => r switch
    {
        AnswerResult.Recorded => "answered",
        AnswerResult.Confirm => "asked for a confirm code",
        AnswerResult.Already a => $"already answered ({a.By})",
        AnswerResult.Changed => "changed before the answer; nothing recorded",
        AnswerResult.Refused f => $"refused ({f.Reason})",
        _ => "answered",
    };

    // ---- The loop ------------------------------------------------------------------------

    private async Task RunAsync(CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            try
            {
                await ConnectAndServeAsync(stop).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested)
            {
                return;
            }
            catch (EngineAwayException)
            {
                if (Snapshot.State is not ProjectConnection.Away) _log.Add(Name, _everConnected ? "Lost the connection to the engine. Reconnecting." : "The engine isn't answering. Waiting for it.");
                await WaitAsync(ProjectConnection.Away, null, stop).ConfigureAwait(false);
                continue;
            }
            catch (ChannelCheckException e)
            {
                _log.Add(Name, $"Not connected: {e.Message}");
                await WaitAsync(ProjectConnection.Refused, e.Message, stop).ConfigureAwait(false);
                continue;
            }
            catch (BadResponseException e)
            {
                _log.Add(Name, $"Error: {e.Message}");
                await WaitAsync(ProjectConnection.Refused, e.Message, stop).ConfigureAwait(false);
                continue;
            }
            catch (RpcException e)
            {
                _log.Add(Name, $"The engine refused: {e.Message}");
                await WaitAsync(ProjectConnection.Refused, e.Message, stop).ConfigureAwait(false);
                continue;
            }
            catch (IOException e)
            {
                _log.Add(Name, $"Lost the connection to the engine ({e.Message}). Reconnecting.");
                await WaitAsync(ProjectConnection.Away, null, stop).ConfigureAwait(false);
            }
        }
    }

    private async Task WaitAsync(ProjectConnection state, string? detail, CancellationToken stop)
    {
        await DropClientAsync().ConfigureAwait(false);
        var wait = _backoff.Next();
        var until = _time.GetUtcNow() + wait;
        Update(s => s with { State = state, Detail = detail, Stale = s.Status is not null, RetryAt = until, Attempt = _backoff.Attempt, SignIn = null });
        await Task.Delay(wait, _time, stop).ConfigureAwait(false);
    }

    private async Task DropClientAsync()
    {
        ProjectClient? old;
        lock (_gate)
        {
            old = _client;
            _client = null;
        }
        if (old is not null) await old.DisposeAsync().ConfigureAwait(false);
    }

    private async Task ConnectAndServeAsync(CancellationToken stop)
    {
        IndexedProject target;
        int pid;
        lock (_gate)
        {
            target = _target;
            pid = _pid;
        }
        var stream = await _opener.OpenAsync(target.Channel, pid, stop).ConfigureAwait(false);
        var client = new ProjectClient(new RpcConnection(stream));
        lock (_gate) _client = client;

        var status = await client.StatusAsync(stop).ConfigureAwait(false);
        if (EngineIndex.Incompatibility(status.Version, status.Capabilities) is { } why)
            throw new ChannelCheckException(why);
        _backoff.Reset();
        _log.Add(Name, _everConnected ? "Reconnected to the engine." : "Connected to the engine.");
        _everConnected = true;
        Update(s => s with
        {
            State = status.HeldReason is null ? ProjectConnection.Connected : ProjectConnection.Held,
            Detail = status.HeldReason,
            Stale = false,
            Status = status,
            RetryAt = null,
            Attempt = 0,
            CanShowAgents = status.Capabilities.Contains("transcript"),
        });
        LogActivity(status);

        await EnsureSessionAsync(client, stop).ConfigureAwait(false);

        var nextStatus = _time.GetUtcNow();
        var nextTranscript = _time.GetUtcNow();
        var fresh = true;
        while (!stop.IsCancellationRequested)
        {
            var now = _time.GetUtcNow();
            if (now >= nextStatus)
            {
                if (!fresh) status = await client.StatusAsync(stop).ConfigureAwait(false);
                fresh = false;
                var inbox = await Retrying(client, (c, s) => c.InboxListAsync(s, stop), stop).ConfigureAwait(false);
                var current = status;
                Update(s => s with
                {
                    State = current.HeldReason is null ? ProjectConnection.Connected : ProjectConnection.Held,
                    Detail = current.HeldReason,
                    Stale = false,
                    Status = current,
                    Inbox = inbox,
                    InboxRead = true,
                });
                LogActivity(current);
                nextStatus = now + _timings.StatusEvery;
            }
            if (now >= nextTranscript)
            {
                if (Snapshot.CanShowAgents && status.HeldReason is null) await ReadTranscriptAsync(client, stop).ConfigureAwait(false);
                nextTranscript = now + (_transcriptFast() ? _timings.TranscriptFast : _timings.TranscriptSlow);
            }
            var due = nextStatus < nextTranscript ? nextStatus : nextTranscript;
            var delay = due - _time.GetUtcNow();
            if (delay > TimeSpan.Zero)
            {
                var poke = _poke.Task;
                await Task.WhenAny(poke, Task.Delay(delay, _time, stop)).ConfigureAwait(false);
                stop.ThrowIfCancellationRequested();
                if (poke.IsCompleted)
                {
                    _poke = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                    nextStatus = _time.GetUtcNow().AddTicks(1);
                    nextTranscript = nextStatus;
                }
            }
        }
    }

    private async Task EnsureSessionAsync(ProjectClient client, CancellationToken stop)
    {
        if (_session is not null) return;
        var opened = await client.InboxOpenAsync(stop).ConfigureAwait(false);
        var signIn = opened.SignIn;
        if (signIn is { ByCode: true })
        {
            // F-031 FR-12: wait for the owner's code, or for the owner to pick GitHub instead.
            var pending = new PendingSignIn(client, opened.Session);
            lock (_gate) _pending = pending;
            _log.Add(Name, "Waiting for your authenticator code (or GitHub).");
            Update(s => s with { State = ProjectConnection.SignInNeeded, SignIn = signIn });
            try
            {
                signIn = await pending.Done.Task.WaitAsync(stop).ConfigureAwait(false);
            }
            finally
            {
                lock (_gate) _pending = null;
            }
            if (signIn is null)
            {
                _log.Add(Name, "Signed in with a code.");
                Update(s => s with { State = s.Status?.HeldReason is null ? ProjectConnection.Connected : ProjectConnection.Held, SignIn = null });
            }
        }
        if (signIn is { ByCode: false })
        {
            _log.Add(Name, "Waiting for your GitHub sign-in.");
            Update(s => s with { State = ProjectConnection.SignInNeeded, SignIn = signIn });
            while (!await client.AwaitApprovalAsync(opened.Session, _timings.ApprovalWaitSeconds, stop).ConfigureAwait(false))
            {
                stop.ThrowIfCancellationRequested();
            }
            _log.Add(Name, "Signed in.");
            Update(s => s with { State = s.Status?.HeldReason is null ? ProjectConnection.Connected : ProjectConnection.Held, SignIn = null });
        }
        lock (_gate) _session = opened.Session;
    }

    /// <summary>A console call that opens a new session once if the engine no longer knows the old one (FR-9).</summary>
    private async Task<T> Retrying<T>(ProjectClient client, Func<ProjectClient, string, Task<T>> call, CancellationToken stop)
    {
        try
        {
            return await call(client, _session!).ConfigureAwait(false);
        }
        catch (RpcException e) when (e.Code == ChannelErrors.NoSession)
        {
            lock (_gate) _session = null;
            await EnsureSessionAsync(client, stop).ConfigureAwait(false);
            return await call(client, _session!).ConfigureAwait(false);
        }
    }

    private async Task ReadTranscriptAsync(ProjectClient client, CancellationToken stop)
    {
        TranscriptPage page;
        try
        {
            page = await Retrying(client, (c, s) => c.TranscriptAsync(s, _transcriptAfter, stop), stop).ConfigureAwait(false);
        }
        catch (RpcException e) when (e.Code == ChannelErrors.ProjectHeld)
        {
            return;
        }
        lock (_gate)
        {
            _transcriptAfter = page.Next;
            _skipped += page.Skipped;
            foreach (var e in page.Entries)
            {
                if (!_transcripts.TryGetValue(e.Run, out var list)) _transcripts[e.Run] = list = [];
                list.Add(e);
                if (list.Count > TranscriptKeep) list.RemoveRange(0, list.Count - TranscriptKeep);
            }
            var live = page.Agents.Select(a => a.Run).ToHashSet(StringComparer.Ordinal);
            foreach (var gone in _transcripts.Keys.Where(k => !live.Contains(k)).ToList()) _transcripts.Remove(gone);
        }
        Update(s => s with { Agents = page.Agents });
    }

    private void LogActivity(EngineStatus status)
    {
        var key = string.Join("|", status.Features.Select(f => $"{f.Id}:{f.Stage}:{f.Activity}"));
        if (key == _lastActivityKey) return;
        var before = _lastActivityKey;
        _lastActivityKey = key;
        if (before is null) return;
        foreach (var f in status.Features)
            if (!before.Contains($"{f.Id}:{f.Stage}:{f.Activity}", StringComparison.Ordinal))
                _log.Add(Name, $"{f.Id} ({Text.Words.Stage(f.Stage)}): {Text.Words.Activity(f.Activity)}");
    }

    private void Update(Func<ProjectSnapshot, ProjectSnapshot> change)
    {
        lock (_gate) _snapshot = change(_snapshot);
        Changed?.Invoke(this);
    }

    /// <summary>Closes the console session (FR-14) and ends the loop.</summary>
    public async ValueTask DisposeAsync()
    {
        if (Interlocked.Exchange(ref _disposed, 1) == 1) return;
        string? session;
        ProjectClient? client;
        lock (_gate)
        {
            session = _session;
            client = _client;
            _session = null;
        }
        if (session is not null && client is { IsClosed: false })
        {
            try
            {
                using var quick = new CancellationTokenSource(TimeSpan.FromSeconds(3));
                await client.InboxCloseAsync(session, quick.Token).ConfigureAwait(false);
            }
            catch (Exception e) when (e is EngineAwayException or RpcException or OperationCanceledException or BadResponseException)
            {
                // The engine ends unused sessions on its own.
            }
        }
        await _stop.CancelAsync().ConfigureAwait(false);
        if (_loop is not null)
        {
            try { await _loop.ConfigureAwait(false); } catch (OperationCanceledException) { }
        }
        await DropClientAsync().ConfigureAwait(false);
        _stop.Dispose();
    }
}
