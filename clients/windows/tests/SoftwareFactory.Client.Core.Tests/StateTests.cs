using System.Collections.Concurrent;
using System.Text.Json;
using SoftwareFactory.Client.Core.Channel;
using SoftwareFactory.Client.Core.State;

namespace SoftwareFactory.Client.Core.Tests;

/// <summary>A project's channel with items and features the test changes.</summary>
public sealed class FakeProject
{
    public ConcurrentDictionary<string, (string Kind, string Title, bool Blocking)> Items { get; } = new();
    public ConcurrentDictionary<string, string> Activities { get; } = new();
    public HashSet<string> Sessions { get; } = [];
    public string? Held { get; set; }
    public bool SignIn { get; set; }
    public bool Approved { get; set; }
    public int Opened;

    public object? Handle(string method, JsonElement p)
    {
        string Session() => p.GetProperty("session").GetString()!;
        void Need()
        {
            lock (Sessions) if (!Sessions.Contains(Session())) throw new FakeError(ChannelErrors.NoSession, "unknown session");
            if (SignIn && !Approved) throw new FakeError(ChannelErrors.ApprovalPending, "pending");
        }
        switch (method)
        {
            case "engine.status":
                return Held is null
                    ? new { version = "1.16", capabilities = new[] { "transcript" }, uptime_s = 1, features = Activities.Select(a => new { id = a.Key, stage = "requirements_interview", active_agents = 0, activity = a.Value }).ToArray() }
                    : new { version = "1.16", capabilities = new[] { "transcript" }, uptime_s = 1, features = Array.Empty<object>(), held = new { reason = Held } };
            case "inbox.open":
                var s = $"{Interlocked.Increment(ref Opened):x32}";
                lock (Sessions) Sessions.Add(s);
                return SignIn ? new { session = s, approval = new { user_code = "ABCD-1234", verification_uri = SignIn_.DeviceUri } } : new { session = s };
            case "interview.awaitApproval":
                return new { approved = Approved };
            case "inbox.list":
                Need();
                return new { items = Items.OrderBy(i => i.Key).Select(i => new { id = i.Key, kind = i.Value.Kind, title = i.Value.Title, priority = "high", blocking = i.Value.Blocking, rev = 1 }).ToArray() };
            case "engine.transcript":
                Need();
                if (Held is not null) throw new FakeError(ChannelErrors.ProjectHeld, "held");
                return new { agents = Array.Empty<object>(), entries = Array.Empty<object>(), next = 0, skipped = 0 };
            case "inbox.close":
                lock (Sessions) Sessions.Remove(Session());
                return new { ok = true };
            default:
                throw new FakeError(-32601, "unknown");
        }
    }

    private static class SignIn_
    {
        public const string DeviceUri = Channel.SignIn.DeviceUri;
    }
}

public sealed class StateTests : IAsyncLifetime
{
    private static readonly SessionTimings Fast = new(TimeSpan.FromMilliseconds(50), TimeSpan.FromMilliseconds(50), TimeSpan.FromMilliseconds(100), 1);

    private readonly FakeProject _acme = new();
    private readonly FakeProject _beta = new();
    private FakeEngine _acmeEngine = null!;
    private FakeEngine _betaEngine = null!;
    private readonly FakeIndex _index = new();
    private FactoryState _state = null!;
    private readonly ConcurrentQueue<Waiting> _notified = new();

    public Task InitializeAsync()
    {
        _acmeEngine = new FakeEngine(_acme.Handle);
        _betaEngine = new FakeEngine(_beta.Handle);
        _state = new FactoryState(_index, new TcpOpener(), TimeProvider.System, new LogBook(TimeProvider.System), Fast, TimeSpan.FromMilliseconds(50));
        _state.WaitingAppeared += _notified.Enqueue;
        return Task.CompletedTask;
    }

    public async Task DisposeAsync()
    {
        await _state.DisposeAsync();
        await _acmeEngine.DisposeAsync();
        await _betaEngine.DisposeAsync();
    }

    private static async Task Until(Func<bool> cond, int ms = 10_000)
    {
        var end = DateTime.UtcNow.AddMilliseconds(ms);
        while (!cond())
        {
            if (DateTime.UtcNow > end) throw new TimeoutException("condition not met");
            await Task.Delay(20);
        }
    }

    private ProjectSnapshot? Snap(string name) => _state.Project(name)?.Snapshot;

    [Fact]
    public async Task NoIndex_WaitsForTheEngineWithTheReconnectCountdown()
    {
        _state.Start();
        await Until(() => _state.Engine.State == EngineConnection.Away);
        Assert.NotNull(_state.Engine.RetryAt);
        Assert.Contains(_state.Log.Snapshot(), l => l.Text.StartsWith("The engine isn't running", StringComparison.Ordinal));
        _index.Current = FakeIndex.Of(("acme", _acmeEngine));
        await Until(() => Snap("acme")?.State == ProjectConnection.Connected, 15_000);
    }

    [Fact]
    public async Task AllProjects_AreListedWithTheirItemsAndAProjectThatLeavesIsStopped()
    {
        _acme.Items["D-0001"] = ("decision", "Pick a library", true);
        _beta.Items["S-0002"] = ("security", "Accept a risk", false);
        _index.Current = FakeIndex.Of(("acme", _acmeEngine), ("beta", _betaEngine));
        _state.Start();
        await Until(() => Snap("acme")?.Inbox.Count == 1 && Snap("beta")?.Inbox.Count == 1);
        Assert.Equal(["acme", "beta"], _state.Projects.Select(p => p.Name));

        _index.Current = FakeIndex.Of(("acme", _acmeEngine));
        await Until(() => Snap("beta")?.State == ProjectConnection.Stopped);
        Assert.Equal(ProjectConnection.Connected, Snap("acme")!.State);
        await Until(() => _beta.Sessions.Count == 0);
    }

    [Fact]
    public async Task Notifications_OnlyForNewBlockingItemsAndQuestions()
    {
        _acme.Items["D-0001"] = ("decision", "Already open", true);
        _index.Current = FakeIndex.Of(("acme", _acmeEngine));
        _state.Start();
        await Until(() => Snap("acme")?.Inbox.Count == 1);
        await Task.Delay(200);
        Assert.Empty(_notified);

        _acme.Items["D-0002"] = ("decision", "New one", true);
        _acme.Items["N-0003"] = ("notice", "Not blocking", false);
        _acme.Activities["F-004"] = "waiting_for_owner";
        await Until(() => _notified.Count >= 2);
        await Task.Delay(200);
        Assert.Equal(["D-0002", "F-004"], _notified.Select(w => w.Id).Order());
    }

    [Fact]
    public async Task EngineRestart_MarksStaleReconnectsAndOpensANewSession()
    {
        _index.Current = FakeIndex.Of(("acme", _acmeEngine));
        _state.Start();
        await Until(() => Snap("acme")?.State == ProjectConnection.Connected && _acme.Opened == 1);

        lock (_acme.Sessions) _acme.Sessions.Clear();
        _acmeEngine.DropConnections();
        await Until(() => Snap("acme")?.State == ProjectConnection.Away);
        Assert.True(Snap("acme")!.Stale);

        await Until(() => Snap("acme") is { State: ProjectConnection.Connected, Stale: false } && _acme.Opened >= 2, 15_000);
        var log = _state.Log.Snapshot().Select(l => l.Text).ToList();
        Assert.Contains("Lost the connection to the engine. Reconnecting.", log);
        Assert.Contains("Reconnected to the engine.", log);
    }

    [Fact]
    public async Task HeldProject_ShowsItsReasonAndOnlyItsHoldItem()
    {
        _acme.Held = "a change to mcp_servers";
        _acme.Items["S-0009"] = ("security", "Pinned owner keys changed", true);
        _index.Current = FakeIndex.Of(("acme", _acmeEngine));
        _state.Start();
        await Until(() => Snap("acme")?.State == ProjectConnection.Held && Snap("acme")!.Inbox.Count == 1);
        Assert.Equal("a change to mcp_servers", Snap("acme")!.Detail);
    }

    [Fact]
    public async Task SignIn_OneProjectWaitsWhileTheOtherWorks()
    {
        _acme.SignIn = true;
        _beta.Items["D-0005"] = ("decision", "Beta item", true);
        _index.Current = FakeIndex.Of(("acme", _acmeEngine), ("beta", _betaEngine));
        _state.Start();
        await Until(() => Snap("acme")?.State == ProjectConnection.SignInNeeded && Snap("beta")?.Inbox.Count == 1);
        Assert.Equal("ABCD-1234", Snap("acme")!.SignIn!.UserCode);

        _acme.Approved = true;
        await Until(() => Snap("acme")?.State == ProjectConnection.Connected);
        Assert.Null(Snap("acme")!.SignIn);
    }

    [Fact]
    public async Task Answer_GoesThroughTheProjectsSessionAndIsLogged()
    {
        _acmeEngine.Handler = (m, p) => m == "inbox.answer" ? new { recorded = true } : _acme.Handle(m, p);
        _index.Current = FakeIndex.Of(("acme", _acmeEngine));
        _state.Start();
        await Until(() => Snap("acme")?.State == ProjectConnection.Connected && _acme.Sessions.Count == 1);
        await Task.Delay(100);
        var r = await _state.Project("acme")!.AnswerAsync("D-0001", 1, "approve", null, "reply-1");
        Assert.IsType<AnswerResult.Recorded>(r);
        var sent = _acmeEngine.Calls.Last(c => c.Method == "inbox.answer").Params;
        Assert.Contains(sent.GetProperty("session").GetString()!, _acme.Sessions);
        Assert.Contains(_state.Log.Snapshot(), l => l.Project == "acme" && l.Text == "D-0001: answered");
    }

    [Fact]
    public async Task Dispose_ClosesEveryConsoleSession()
    {
        _index.Current = FakeIndex.Of(("acme", _acmeEngine), ("beta", _betaEngine));
        _state.Start();
        await Until(() => _acme.Sessions.Count == 1 && _beta.Sessions.Count == 1);
        await Task.Delay(100);
        await _state.DisposeAsync();
        Assert.Empty(_acme.Sessions);
        Assert.Empty(_beta.Sessions);
        _state = new FactoryState(_index, new TcpOpener(), TimeProvider.System, new LogBook(TimeProvider.System));
    }
}
