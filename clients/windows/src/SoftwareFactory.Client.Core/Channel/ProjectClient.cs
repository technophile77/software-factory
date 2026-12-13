using System.Text.Json;
using System.Text.RegularExpressions;

namespace SoftwareFactory.Client.Core.Channel;

/// <summary>
/// Typed calls to one project's channel, as the console makes them (F-021, F-024,
/// F-027). Every answer is read strictly; text is cleaned before it leaves this class.
/// </summary>
public sealed partial class ProjectClient(RpcConnection rpc) : IAsyncDisposable
{
    private static readonly TimeSpan CallTimeout = TimeSpan.FromSeconds(30);

    /// <summary>True once the connection has dropped.</summary>
    public bool IsClosed => rpc.IsClosed;

    /// <summary><c>engine.status</c>.</summary>
    public async Task<EngineStatus> StatusAsync(CancellationToken cancel = default) =>
        EngineStatus.Parse(await rpc.CallAsync("engine.status", null, CallTimeout, cancel).ConfigureAwait(false));

    /// <summary><c>inbox.open</c>: a console session, approved unless a sign-in is returned.</summary>
    public async Task<SessionOpened> InboxOpenAsync(CancellationToken cancel = default) =>
        Opened(await rpc.CallAsync("inbox.open", null, CallTimeout, cancel).ConfigureAwait(false));

    /// <summary><c>interview.awaitApproval</c>: true once GitHub confirmed the owner; waits up to <paramref name="waitSeconds"/>.</summary>
    public async Task<bool> AwaitApprovalAsync(string session, int waitSeconds, CancellationToken cancel = default)
    {
        var r = await rpc.CallAsync("interview.awaitApproval", new { session, wait_s = waitSeconds }, TimeSpan.FromSeconds(waitSeconds + 30), cancel).ConfigureAwait(false);
        return Read.Bool(Read.Obj(r, "approval"), "approved");
    }

    /// <summary><c>session.submitCode</c> (F-031): signs the pending session in with an authenticator code; a wrong code throws <see cref="RpcException"/>.</summary>
    public async Task SubmitCodeAsync(string session, string code, CancellationToken cancel = default)
    {
        if (!SignIn.IsCode(code)) throw new ArgumentException("A code is 6 digits.", nameof(code));
        var r = await rpc.CallAsync("session.submitCode", new { session, code }, CallTimeout, cancel).ConfigureAwait(false);
        if (!Read.Bool(Read.Obj(r, "approval"), "approved")) throw new BadResponseException("The engine didn't confirm the sign-in.");
    }

    /// <summary><c>session.useGitHub</c> (F-031): the owner chose GitHub; returns its device sign-in.</summary>
    public async Task<SignIn> UseGitHubAsync(string session, CancellationToken cancel = default)
    {
        var r = Read.Obj(await rpc.CallAsync("session.useGitHub", new { session }, CallTimeout, cancel).ConfigureAwait(false), "sign-in");
        var signIn = SignIn.Parse(Read.Field(r, "approval"));
        if (signIn.ByCode) throw new BadResponseException("The engine didn't start the GitHub sign-in.");
        return signIn;
    }

    /// <summary><c>inbox.list</c>.</summary>
    public async Task<IReadOnlyList<InboxEntry>> InboxListAsync(string session, CancellationToken cancel = default)
    {
        var r = Read.Obj(await rpc.CallAsync("inbox.list", new { session }, CallTimeout, cancel).ConfigureAwait(false), "inbox");
        return Read.Array(r, "items").Select(i =>
        {
            Read.Obj(i, "item");
            return new InboxEntry(
                Read.Id(i, "id", InboxId()), Read.Id(i, "kind"), Read.Text(i, "title", singleLine: true), Read.OptId(i, "feature"),
                Read.Has(i, "priority") ? Read.Text(i, "priority", singleLine: true) : string.Empty,
                Read.Bool(i, "blocking"), Read.Has(i, "rev") ? Read.Int(i, "rev") : 0, Read.Bool(i, "review"));
        }).ToList();
    }

    /// <summary><c>inbox.show</c>.</summary>
    public async Task<InboxItem> InboxShowAsync(string session, string item, CancellationToken cancel = default)
    {
        var r = Read.Obj(await rpc.CallAsync("inbox.show", new { session, item }, CallTimeout, cancel).ConfigureAwait(false), "item");
        static IReadOnlyList<Section> Sections(JsonElement o, string name, bool optional) =>
            Read.Array(o, name, optional).Select(s => new Section(Read.Text(Read.Obj(s, "section"), "name", singleLine: true), Read.Text(s, "text"))).ToList();
        return new InboxItem(
            Read.Id(r, "id", InboxId()), Read.Int(r, "rev"), Read.Id(r, "kind"),
            Sections(r, "sections", optional: false), Sections(r, "private", optional: true),
            Read.Array(r, "actions").Select(a => new ItemAction(Read.Id(Read.Obj(a, "action"), "action", ActionId()), Read.Text(a, "label", singleLine: true))).ToList());
    }

    /// <summary>
    /// <c>inbox.answer</c>. <paramref name="replyId"/> is kept by the caller so a resend after a lost
    /// answer is recognised by the engine; a Review's overrule with an option is sent as
    /// <c>overrule</c> plus <c>option</c> (channel v1.12).
    /// </summary>
    public async Task<AnswerResult> InboxAnswerAsync(string session, string item, long rev, string action, string? note, string replyId, CancellationToken cancel = default)
    {
        string? option = null;
        bool? revert = null;
        var wire = action;
        var m = ReviewOption().Match(action);
        if (m.Success)
        {
            wire = "overrule";
            option = m.Groups[2].Value;
            if (m.Groups[1].Value == "revert") revert = true;
        }
        var r = await rpc.CallAsync("inbox.answer", new { session, item, rev, action = wire, note, reply_id = replyId, option, revert }, CallTimeout, cancel).ConfigureAwait(false);
        return Answer(r);
    }

    /// <summary><c>inbox.confirm</c>.</summary>
    public async Task<AnswerResult> InboxConfirmAsync(string session, string item, long rev, string code, CancellationToken cancel = default) =>
        Answer(await rpc.CallAsync("inbox.confirm", new { session, item, rev, code }, CallTimeout, cancel).ConfigureAwait(false));

    /// <summary><c>inbox.sessionLog</c> (channel v1.18, F-032 FR-8): one page of the session log an item keeps, as plain text.</summary>
    public async Task<SessionLogPage> InboxSessionLogAsync(string session, string item, long offset, CancellationToken cancel = default)
    {
        var r = Read.Obj(await rpc.CallAsync("inbox.sessionLog", new { session, item, offset }, CallTimeout, cancel).ConfigureAwait(false), "session log");
        var entries = Read.Array(r, "entries").Select(e => e.ValueKind == JsonValueKind.String
            ? Text.EngineText.Clean(e.GetString())
            : throw new BadResponseException("The engine sent an invalid session log entry.")).ToList();
        long? next = Read.Has(r, "next") ? Read.Int(r, "next") : null;
        return new SessionLogPage(entries, next, Read.Int(r, "total"));
    }

    /// <summary><c>inbox.close</c>.</summary>
    public Task InboxCloseAsync(string session, CancellationToken cancel = default) =>
        rpc.CallAsync("inbox.close", new { session }, CallTimeout, cancel);

    /// <summary><c>engine.transcript</c>; <paramref name="after"/> is the last page's <c>next</c>.</summary>
    public async Task<TranscriptPage> TranscriptAsync(string session, long? after, CancellationToken cancel = default)
    {
        var r = Read.Obj(await rpc.CallAsync("engine.transcript", new { session, after }, CallTimeout, cancel).ConfigureAwait(false), "transcript");
        var agents = Read.Array(r, "agents").Select(a =>
        {
            Read.Obj(a, "agent");
            return new AgentRun(Read.Id(a, "run"), Read.Id(a, "feature"), Read.Id(a, "role"), Read.Time(a, "started_at"), Read.Bool(a, "ended"), Read.OptNumber(a, "cost_usd"));
        }).ToList();
        var entries = Read.Array(r, "entries").Select(e =>
        {
            Read.Obj(e, "entry");
            var kind = Read.Id(e, "kind");
            if (kind is not ("text" or "tool")) throw new BadResponseException("The engine sent an invalid transcript entry kind.");
            return new TranscriptEntry(Read.Int(e, "seq"), Read.Time(e, "at"), Read.Id(e, "run"), Read.Id(e, "feature"), Read.Id(e, "role"), kind,
                Text.EngineText.Head(Read.Text(e, "text", singleLine: kind == "tool"), 8000));
        }).ToList();
        return new TranscriptPage(agents, entries, Read.Int(r, "next"), Read.Has(r, "skipped") ? Read.Int(r, "skipped") : 0);
    }

    /// <summary><c>interview.open</c>; <paramref name="takeover"/> only after the owner confirmed it.</summary>
    public async Task<SessionOpened> InterviewOpenAsync(string feature, bool takeover, CancellationToken cancel = default) =>
        Opened(await rpc.CallAsync("interview.open", new { feature, takeover = takeover ? true : (bool?)null }, CallTimeout, cancel).ConfigureAwait(false));

    /// <summary><c>interview.next</c>: the next item, or null when nothing waits.</summary>
    public async Task<InterviewItem?> InterviewNextAsync(string session, int waitSeconds, CancellationToken cancel = default)
    {
        var r = Read.Obj(await rpc.CallAsync("interview.next", new { session, wait_s = waitSeconds }, TimeSpan.FromSeconds(waitSeconds + 30), cancel).ConfigureAwait(false), "next");
        return Read.Has(r, "item") ? Item(r.GetProperty("item")) : null;
    }

    /// <summary><c>interview.reply</c> with the owner's choice; a repeated <paramref name="replyId"/> changes nothing.</summary>
    public async Task<ReplyResult> InterviewReplyAsync(string session, InterviewItem item, string kind, string text, string replyId, CancellationToken cancel = default)
    {
        var r = Read.Obj(await rpc.CallAsync("interview.reply", new { session, item = item.Id, revision = item.Revision, reply_id = replyId, kind, text }, CallTimeout, cancel).ConfigureAwait(false), "reply");
        return new ReplyResult(Read.Id(r, "status"), Read.Has(r, "next") ? Item(r.GetProperty("next")) : null);
    }

    /// <summary><c>interview.close</c>.</summary>
    public Task InterviewCloseAsync(string session, CancellationToken cancel = default) =>
        rpc.CallAsync("interview.close", new { session }, CallTimeout, cancel);

    /// <inheritdoc />
    public ValueTask DisposeAsync() => rpc.DisposeAsync();

    private static SessionOpened Opened(JsonElement r)
    {
        Read.Obj(r, "session");
        var session = Read.Field(r, "session").GetString();
        if (session is null || !SessionToken().IsMatch(session)) throw new BadResponseException("The engine sent an invalid session.");
        return new SessionOpened(session, Read.Has(r, "approval") ? SignIn.Parse(r.GetProperty("approval")) : null);
    }

    private static AnswerResult Answer(JsonElement r)
    {
        Read.Obj(r, "answer");
        if (Read.Bool(r, "recorded")) return new AnswerResult.Recorded();
        if (Read.Has(r, "confirm"))
        {
            var c = Read.Obj(r.GetProperty("confirm"), "confirm");
            return new AnswerResult.Confirm(Read.Text(c, "words", singleLine: true), Read.Id(c, "code", ConfirmCode()), Read.Time(c, "expires_at"));
        }
        if (Read.Has(r, "already"))
        {
            var a = Read.Obj(r.GetProperty("already"), "already");
            var by = Read.Id(a, "by");
            if (by is not ("github" or "console" or "engine" or "link")) throw new BadResponseException("The engine sent an invalid already.by.");
            var action = Read.OptText(a, "action", singleLine: true);
            return new AnswerResult.Already(by, action is null ? null : Text.EngineText.Head(action, 300));
        }
        if (Read.Has(r, "changed")) return new AnswerResult.Changed(Read.Int(Read.Obj(r.GetProperty("changed"), "changed"), "rev"));
        if (Read.Has(r, "refused"))
        {
            var why = Read.Id(r, "refused");
            if (!AnswerWords.Refusals.ContainsKey(why)) throw new BadResponseException("The engine sent a refusal the app doesn't know.");
            return new AnswerResult.Refused(why);
        }
        throw new BadResponseException("The engine sent an answer the app doesn't know.");
    }

    private static InterviewItem Item(JsonElement i)
    {
        Read.Obj(i, "interview item");
        var kind = Read.Id(i, "kind");
        static IReadOnlyList<Section> List(JsonElement o, string name, Func<JsonElement, Section> one) =>
            Read.Array(o, name, optional: true).Select(one).ToList();
        return new InterviewItem(
            Read.Id(i, "id"), Read.Int(i, "revision"), kind, Read.Id(i, "status"),
            Read.Has(i, "text") ? Read.Text(i, "text") : string.Empty,
            Read.Has(i, "why") ? Read.Text(i, "why") : string.Empty,
            Read.OptId(i, "type"), Read.OptText(i, "about"), Read.OptText(i, "suggested"),
            Read.Array(i, "options", optional: true).Select(o => o.ValueKind == JsonValueKind.String
                ? Text.EngineText.Clean(o.GetString()) : throw new BadResponseException("The engine sent an invalid option.")).ToList(),
            List(i, "findings", f => new Section(Read.Text(Read.Obj(f, "finding"), "source", singleLine: true), Read.Text(f, "text"))),
            List(i, "advice", a =>
            {
                Read.Obj(a, "advice");
                var status = Read.Id(a, "status");
                var body = status == "done" ? Read.Text(a, "text") : status == "failed" ? Read.OptText(a, "reason", singleLine: true) ?? "Failed." : "Running.";
                return new Section($"Advisor call {Read.Id(a, "call")} ({status})", body);
            }),
            List(i, "sources", s =>
            {
                Read.Obj(s, "source");
                return new Section(Read.Text(s, "spec_ref", singleLine: true), $"{Read.Text(s, "section", singleLine: true)}: \"{Read.Text(s, "quote", singleLine: true)}\"");
            }));
    }

    [GeneratedRegex("^[DTHSMNE]-\\d{4,8}$")]
    private static partial Regex InboxId();

    [GeneratedRegex("^(?:choose:[A-D]|step:[1-9]\\d?|approve|reject|changes|research|defer|restore|dismiss|agree|agree_all(?::[A-Za-z0-9_-]{1,32})?|overrule|overrule:[A-D]|revert:[A-D]|more_detail|detail|later)$")]
    private static partial Regex ActionId();

    [GeneratedRegex("^(overrule|revert):([A-D])$")]
    private static partial Regex ReviewOption();

    [GeneratedRegex("^[A-Z0-9]{4}$")]
    private static partial Regex ConfirmCode();

    [GeneratedRegex("^[0-9a-f]{32,128}$")]
    private static partial Regex SessionToken();
}
