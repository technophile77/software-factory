using System.Collections.Concurrent;
using System.Text.Json;
using SoftwareFactory.Client.Core.Channel;
using SoftwareFactory.Client.Core.State;

namespace SoftwareFactory.Client.Core.Tests;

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
    public async Task Features_EachProjectKeepsOnlyItsOwnAndUntaggedOnesStay()
    {
        _acme.Tag = "acme";
        _acme.Activities["F-001"] = "developer_working";
        _acme.Others["F-101"] = ("beta", "developer_working");
        _beta.Tag = "beta";
        _beta.Activities["F-101"] = "developer_working";
        _beta.Others["F-001"] = ("acme", "developer_working");
        _index.Current = FakeIndex.Of(("acme", _acmeEngine), ("beta", _betaEngine));
        _state.Start();
        await Until(() => Snap("acme")?.Status is not null && Snap("beta")?.Status is not null);
        Assert.Equal(["F-001"], Snap("acme")!.Status!.Features.Select(f => f.Id));
        Assert.Equal(["F-101"], Snap("beta")!.Status!.Features.Select(f => f.Id));
        Assert.Equal(2, _state.Projects.Sum(p => p.Snapshot.Status?.Features.Count ?? 0));
    }

    [Fact]
    public async Task Features_WithoutAProjectFieldAreKeptButOtherProjectsAreDropped()
    {
        _acme.Activities["F-002"] = "developer_working";
        _acme.Others["F-300"] = ("beta", "developer_working");
        _index.Current = FakeIndex.Of(("acme", _acmeEngine));
        _state.Start();
        await Until(() => Snap("acme")?.Status is not null);
        Assert.Equal(["F-002"], Snap("acme")!.Status!.Features.Select(f => f.Id));
    }

    [Fact]
    public async Task WaitingOf_ForgetsAnotherProjectsQuestion()
    {
        _acme.Tag = "acme";
        _acme.Others["F-101"] = ("beta", "waiting_for_owner");
        _index.Current = FakeIndex.Of(("acme", _acmeEngine));
        _state.Start();
        await Until(() => Snap("acme")?.Status is not null && Snap("acme")!.InboxRead);
        await Task.Delay(200);
        Assert.Empty(FactoryState.WaitingOf(Snap("acme")!));
        Assert.Empty(_notified);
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
    public async Task EngineWithoutARequiredCapability_IsRefusedWithTheMissingNameInTheHeader()
    {
        _acme.Capabilities = ["transcript"];
        _index.Current = FakeIndex.Of(("acme", _acmeEngine));
        _state.Start();
        await Until(() => Snap("acme")?.State == ProjectConnection.Refused);
        Assert.Equal("The engine serves channel v1.2 but lacks inbox. Update the engine.", Snap("acme")!.Detail);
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
    public async Task Code_SignsInAProjectAndAWrongCodeSaysWhyInTheAppsWords()
    {
        _acme.SignIn = true;
        _acme.CodeSignIn = true;
        _index.Current = FakeIndex.Of(("acme", _acmeEngine));
        _state.Start();
        await Until(() => Snap("acme")?.State == ProjectConnection.SignInNeeded);
        Assert.True(Snap("acme")!.SignIn!.ByCode);
        var acme = _state.Project("acme")!;

        Assert.Equal("A code is the 6 digits your authenticator app shows.", await acme.SubmitCodeAsync("12ab"));
        Assert.Empty(_acme.CodesSent);
        Assert.Equal("That code didn't work. Try the next one the app shows.", await acme.SubmitCodeAsync("000000"));
        Assert.Null(await acme.SubmitCodeAsync("123 456"));
        await Until(() => Snap("acme")?.State == ProjectConnection.Connected);
        Assert.Equal(["000000", "123456"], _acme.CodesSent.ToArray());
    }

    [Fact]
    public async Task Code_ARefusedCodeSaysWhenThePcsClockIsOff()
    {
        _acme.SignIn = true;
        _acme.CodeSignIn = true;
        _acme.ClockOffS = -95;
        _index.Current = FakeIndex.Of(("acme", _acmeEngine));
        _state.Start();
        await Until(() => Snap("acme")?.State == ProjectConnection.SignInNeeded);
        Assert.Equal("That code didn't work. Try the next one the app shows. Your PC's clock is 95 s off; codes depend on it.",
            await _state.Project("acme")!.SubmitCodeAsync("000000"));
    }

    [Fact]
    public async Task Code_GitHubInsteadShowsItsDeviceCode()
    {
        _acme.SignIn = true;
        _acme.CodeSignIn = true;
        _index.Current = FakeIndex.Of(("acme", _acmeEngine));
        _state.Start();
        await Until(() => Snap("acme")?.State == ProjectConnection.SignInNeeded);
        await _state.Project("acme")!.UseGitHubAsync();
        await Until(() => Snap("acme")?.SignIn?.UserCode == "WXYZ-6789");
        _acme.Approved = true;
        await Until(() => Snap("acme")?.State == ProjectConnection.Connected);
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
