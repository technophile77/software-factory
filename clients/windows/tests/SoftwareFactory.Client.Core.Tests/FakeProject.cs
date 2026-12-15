using System.Collections.Concurrent;
using System.Text.Json;
using SoftwareFactory.Client.Core.Channel;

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
    /// <summary>F-031: sign-ins take a code (or GitHub); <see cref="RightCode"/> signs in.</summary>
    public bool CodeSignIn { get; set; }
    public string RightCode { get; set; } = "123456";
    public ConcurrentQueue<string> CodesSent { get; } = new();
    /// <summary>F-031 FR-13: sent as <c>clock_off_s</c> with a refused code when set.</summary>
    public int? ClockOffS { get; set; }
    public int Opened;
    /// <summary>What <c>engine.status</c> lists; the real engine reports channel 1.2 and these.</summary>
    public string[] Capabilities { get; set; } = ["inbox", "transcript"];
    public string Version { get; set; } = "1.2";
    /// <summary>The project name the engine tags this project's own features with; null leaves the tag out, as older engines do.</summary>
    public string? Tag { get; set; }
    /// <summary>Features of other running projects, which the real engine also lists on every channel: id to (project, activity).</summary>
    public ConcurrentDictionary<string, (string Project, string Activity)> Others { get; } = new();

    private object[] Features() => Activities.Select(a => (id: a.Key, project: Tag, activity: a.Value))
        .Concat(Others.Select(o => (id: o.Key, project: (string?)o.Value.Project, activity: o.Value.Activity)))
        .Select(f =>
        {
            var o = new Dictionary<string, object> { ["id"] = f.id, ["stage"] = "requirements_interview", ["active_agents"] = 0, ["activity"] = f.activity };
            if (f.project is not null) o["project"] = f.project;
            return (object)o;
        }).ToArray();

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
                    ? new { version = Version, capabilities = Capabilities, uptime_s = 1, features = Features() }
                    : new { version = Version, capabilities = Capabilities, uptime_s = 1, features = Array.Empty<object>(), held = new { reason = Held } };
            case "inbox.open":
                var s = $"{Interlocked.Increment(ref Opened):x32}";
                lock (Sessions) Sessions.Add(s);
                if (SignIn && CodeSignIn) return new { session = s, approval = new { method = "totp", github = true } };
                return SignIn ? new { session = s, approval = new { user_code = "ABCD-1234", verification_uri = SignIn_.DeviceUri } } : new { session = s };
            case "session.submitCode":
                var code = p.GetProperty("code").GetString()!;
                CodesSent.Enqueue(code);
                if (code != RightCode) throw new FakeError(ChannelErrors.CodeInvalid, "That code didn't work.", ClockOffS is int off ? new { attempts_left = 4, clock_off_s = off } : null);
                Approved = true;
                return new { approved = true };
            case "session.useGitHub":
                return new { approval = new { method = "github", user_code = "WXYZ-6789", verification_uri = SignIn_.DeviceUri, expires_at = "2026-12-13T05:00:00Z" } };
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
