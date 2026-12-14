using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using SoftwareFactory.Client.Core.Channel;

namespace SoftwareFactory.Client.Core.Tests;

public sealed class ChannelTests : IAsyncLifetime
{
    private FakeEngine _engine = null!;
    private ProjectClient _client = null!;

    public object? Handle(string method, JsonElement p) => method switch
    {
        "engine.status" => new
        {
            version = "1.16", capabilities = new[] { "transcript", "BAD CAP" }, uptime_s = 5,
            features = new object[] { new { id = "F-001", stage = "build_and_test_prep", active_agents = 1, activity = "developer_working", waiting_on = new[] { "D-0001" } } },
        },
        "inbox.open" => new { session = new string('a', 32) },
        "inbox.list" => new { items = new object[] { new { id = "D-0001", kind = "decision", title = "Pick\u001b[31m one", feature = "F-001", priority = "high", blocking = true, rev = 3 } } },
        "inbox.show" => p.GetProperty("item").GetString() == "D-0002"
            ? new { id = "D-0002", rev = 1, kind = "decision", sections = Array.Empty<object>(), actions = new object[] { new { action = "rm -rf", label = "x" } } }
            : new
            {
                id = "D-0001", rev = 3, kind = "decision",
                sections = new object[] { new { name = "Question", text = "Which?‮" } },
                @private = new object[] { new { name = "Detail", text = "private" } },
                actions = new object[] { new { action = "choose:A", label = "Option A: Ink" }, new { action = "overrule:B", label = "Overrule: Option B" } },
            },
        "inbox.answer" => p.GetProperty("action").GetString() switch
        {
            "approve" => new { confirm = new { words = "Confirm: approve the merge.", code = "AB12", expires_at = "2026-12-13T05:00:00Z" } },
            "reject" => new { already = new { by = "github", action = "Approve" } },
            "defer" => (object)new { changed = new { rev = 4 } },
            "dismiss" => new { refused = "not_allowed" },
            _ => new { recorded = true },
        },
        "inbox.confirm" => throw new FakeError(-32602, "bad"),
        "inbox.sessionLog" => p.GetProperty("offset").GetInt64() == 0
            ? new { entries = new object[] { "Tool call: Grep {\"pattern\":\"x\"}", "Agent: done\u001b[31m" }, next = (long?)2, total = 3L }
            : (object)new { entries = new object[] { 7 }, next = (long?)null, total = 3L },
        "engine.transcript" => new
        {
            agents = new object[] { new { run = "r1", feature = "F-001", role = "developer", started_at = "2026-12-13T04:00:00Z", cost_usd = 0.5 } },
            entries = new object[] { new { seq = 1, at = "2026-12-13T04:00:01Z", run = "r1", feature = "F-001", role = "developer", kind = "tool", text = "Bash npm test\nrm" } },
            next = 2, skipped = 37,
        },
        "interview.open" => throw new FakeError(-32001, "busy", new { started_at = "2026-12-13T04:00:00Z" }),
        _ => throw new FakeError(-32601, "no such method \u001b[2J"),
    };

    public async Task InitializeAsync()
    {
        _engine = new FakeEngine(Handle);
        _client = new ProjectClient(new RpcConnection(await new TcpOpener().OpenAsync($"tcp:{_engine.Port}", 1, default)));
    }

    public async Task DisposeAsync()
    {
        await _client.DisposeAsync();
        await _engine.DisposeAsync();
    }

    [Fact]
    public async Task Status_ReadsFeaturesAndDropsBadCapabilities()
    {
        var s = await _client.StatusAsync();
        Assert.Equal("1.16", s.Version);
        Assert.Equal(["transcript"], s.Capabilities);
        var f = Assert.Single(s.Features);
        Assert.Equal(("F-001", "developer_working", 1), (f.Id, f.Activity, f.ActiveAgents));
        Assert.Equal(["D-0001"], f.WaitingOn);
    }

    [Fact]
    public async Task InboxList_CleansTitles()
    {
        var item = Assert.Single(await _client.InboxListAsync("s"));
        Assert.Equal("Pick one", item.Title);
        Assert.True(item.Blocking);
    }

    [Fact]
    public async Task InboxShow_ReadsSectionsPrivateDetailAndActions()
    {
        var i = await _client.InboxShowAsync("s", "D-0001");
        Assert.Equal("Which?", i.Sections[0].Text);
        Assert.Equal("private", i.Private[0].Text);
        Assert.Equal(["choose:A", "overrule:B"], i.Actions.Select(a => a.Action));
    }

    [Fact]
    public async Task InboxShow_RefusesAnActionTheChannelDoesNotDefine() =>
        await Assert.ThrowsAsync<BadResponseException>(() => _client.InboxShowAsync("s", "D-0002"));

    [Fact]
    public async Task InboxAnswer_SendsAReviewOverruleAsOverrulePlusOption()
    {
        Assert.IsType<AnswerResult.Recorded>(await _client.InboxAnswerAsync("s", "D-0001", 3, "overrule:B", "why", "r-1"));
        var sent = _engine.Calls.Last(c => c.Method == "inbox.answer").Params;
        Assert.Equal("overrule", sent.GetProperty("action").GetString());
        Assert.Equal("B", sent.GetProperty("option").GetString());
        Assert.False(sent.TryGetProperty("revert", out _));
        Assert.Equal("r-1", sent.GetProperty("reply_id").GetString());

        await _client.InboxAnswerAsync("s", "D-0001", 3, "revert:C", null, "r-2");
        sent = _engine.Calls.Last(c => c.Method == "inbox.answer").Params;
        Assert.True(sent.GetProperty("revert").GetBoolean());
        Assert.False(sent.TryGetProperty("note", out _));
    }

    [Fact]
    public async Task InboxAnswer_ReadsEveryResult()
    {
        var c = Assert.IsType<AnswerResult.Confirm>(await _client.InboxAnswerAsync("s", "D-0001", 3, "approve", null, "a"));
        Assert.Equal("AB12", c.Code);
        Assert.Equal(new AnswerResult.Already("github", "Approve"), await _client.InboxAnswerAsync("s", "D-0001", 3, "reject", null, "b"));
        Assert.Equal(new AnswerResult.Changed(4), await _client.InboxAnswerAsync("s", "D-0001", 3, "defer", null, "c"));
        Assert.Equal(new AnswerResult.Refused("not_allowed"), await _client.InboxAnswerAsync("s", "D-0001", 3, "dismiss", null, "d"));
    }

    [Fact]
    public async Task SessionLog_PagesAreCleanedAndABadEntryIsRefused()
    {
        var page = await _client.InboxSessionLogAsync("s", "D-0001", 0);
        Assert.Equal(2, page.Entries.Count);
        Assert.Equal("Agent: done", page.Entries[1]);
        Assert.Equal(2, page.Next);
        Assert.Equal(3, page.Total);
        await Assert.ThrowsAsync<BadResponseException>(() => _client.InboxSessionLogAsync("s", "D-0001", 2));
    }

    [Fact]
    public async Task Transcript_ToolLinesAreOneLineAndSkippedIsCounted()
    {
        var page = await _client.TranscriptAsync("s", null);
        Assert.Equal("Bash npm test rm", page.Entries[0].Text);
        Assert.Equal(37, page.Skipped);
        Assert.Equal(0.5, page.Agents[0].CostUsd);
    }

    [Fact]
    public async Task Errors_CarryTheirCodeACleanedMessageAndBusysStartTime()
    {
        var busy = await Assert.ThrowsAsync<RpcException>(() => _client.InterviewOpenAsync("F-001", false));
        Assert.Equal(ChannelErrors.Busy, busy.Code);
        Assert.Equal("2026-12-13T04:00:00Z", busy.StartedAt);
        var other = await Assert.ThrowsAsync<RpcException>(() => _client.InterviewCloseAsync("x"));
        Assert.Equal("no such method ", other.Message);
    }
}

public class ChannelSafetyTests
{
    [Fact]
    public async Task SignIn_OnlyGithubsDeviceAddressAndAWellFormedCodeAreShown()
    {
        await using var engine = new FakeEngine((m, _) => new { session = new string('b', 32), approval = new { user_code = "ABCD-1234", verification_uri = "https://evil.example/login", expires_at = "2026-12-13T05:00:00Z" } });
        await using var client = new ProjectClient(new RpcConnection(await new TcpOpener().OpenAsync($"tcp:{engine.Port}", 1, default)));
        await Assert.ThrowsAsync<BadResponseException>(() => client.InboxOpenAsync());

        engine.Handler = (m, _) => new { session = new string('b', 32), approval = new { user_code = "ABCD-1234", verification_uri = SignIn.DeviceUri } };
        var ok = await client.InboxOpenAsync();
        Assert.Equal("ABCD-1234", ok.SignIn!.UserCode);
    }

    [Fact]
    public async Task SignIn_ACodeSignInIsReadAndOnlySixDigitsAreSent()
    {
        await using var engine = new FakeEngine((m, _) => new { session = new string('b', 32), approval = new { method = "totp", github = true } });
        await using var client = new ProjectClient(new RpcConnection(await new TcpOpener().OpenAsync($"tcp:{engine.Port}", 1, default)));
        var opened = await client.InboxOpenAsync();
        Assert.True(opened.SignIn!.ByCode);
        await Assert.ThrowsAsync<ArgumentException>(() => client.SubmitCodeAsync(opened.Session, "12345a"));

        engine.Handler = (m, _) => new { approval = new { method = "totp", github = true } };
        await Assert.ThrowsAsync<BadResponseException>(() => client.UseGitHubAsync(opened.Session));
    }

    [Fact]
    public async Task Connection_AFrameOverOneMebibyteClosesIt()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        var server = Task.Run(async () =>
        {
            using var s = await listener.AcceptTcpClientAsync();
            var ns = s.GetStream();
            var buf = new byte[4096];
            _ = await ns.ReadAsync(buf);
            var big = Encoding.UTF8.GetBytes("{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":\"" + new string('x', RpcConnection.MaxFrame) + "\"}\n");
            try { await ns.WriteAsync(big); } catch (IOException) { }
            await Task.Delay(500);
        });
        await using var rpc = new RpcConnection(await new TcpOpener().OpenAsync($"tcp:{port}", 1, default));
        await Assert.ThrowsAsync<EngineAwayException>(() => rpc.CallAsync("engine.status", null, TimeSpan.FromSeconds(10)));
        Assert.True(rpc.IsClosed);
        await server;
    }

    [Fact]
    public async Task Connection_NotificationsAreIgnoredAndADropEndsPendingCalls()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        var server = Task.Run(async () =>
        {
            using var s = await listener.AcceptTcpClientAsync();
            var ns = s.GetStream();
            var buf = new byte[4096];
            _ = await ns.ReadAsync(buf);
            await ns.WriteAsync(Encoding.UTF8.GetBytes("{\"jsonrpc\":\"2.0\",\"method\":\"inbox.itemFiled\",\"params\":{}}\n{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"ok\":true}}\n"));
            _ = await ns.ReadAsync(buf);
        });
        await using var rpc = new RpcConnection(await new TcpOpener().OpenAsync($"tcp:{port}", 1, default));
        var r = await rpc.CallAsync("engine.status", null, TimeSpan.FromSeconds(10));
        Assert.True(r.GetProperty("ok").GetBoolean());
        var pending = rpc.CallAsync("inbox.list", new { session = "s" }, TimeSpan.FromSeconds(10));
        await server;
        await Assert.ThrowsAsync<EngineAwayException>(() => pending);
    }

    [Fact]
    public async Task Connection_TimesOutWhenTheEngineDoesNotAnswer()
    {
        await using var engine = new FakeEngine((m, _) => { Thread.Sleep(2000); return new { }; });
        await using var rpc = new RpcConnection(await new TcpOpener().OpenAsync($"tcp:{engine.Port}", 1, default));
        await Assert.ThrowsAsync<EngineAwayException>(() => rpc.CallAsync("engine.status", null, TimeSpan.FromMilliseconds(200)));
    }
}
