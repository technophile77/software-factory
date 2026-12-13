using SoftwareFactory.Client.Core.Channel;
using SoftwareFactory.Client.Core.State;

namespace SoftwareFactory.Client.Core.Interview;

/// <summary>
/// One feature's interview opened from the app (FR-5): it holds the feature's session
/// lock until closed, shows each waiting item and sends the owner's replies. A reply that
/// may be lost is never resent on its own; the window asks, and a resend carries the same
/// reply id (F-018 FR-13).
/// </summary>
public sealed class InterviewSession(ProjectSession project, string feature, string session) : IAsyncDisposable
{
    /// <summary>How long <c>interview.next</c> waits for research.</summary>
    public const int NextWaitSeconds = 10;

    /// <summary>The feature's id.</summary>
    public string Feature { get; } = feature;

    /// <summary>The project's session.</summary>
    public ProjectSession Project { get; } = project;

    /// <summary>
    /// Opens the interview. A <see cref="RpcException"/> with <see cref="ChannelErrors.Busy"/>
    /// means another session holds the lock: the window asks before calling again with
    /// <paramref name="takeover"/>.
    /// </summary>
    public static async Task<(InterviewSession Session, SignIn? SignIn)> OpenAsync(ProjectSession project, string feature, bool takeover, CancellationToken cancel = default)
    {
        ArgumentNullException.ThrowIfNull(project);
        var opened = await project.Client.InterviewOpenAsync(feature, takeover, cancel).ConfigureAwait(false);
        return (new InterviewSession(project, feature, opened.Session), opened.SignIn);
    }

    /// <summary>Waits for the owner's GitHub sign-in; false when it isn't done yet.</summary>
    public Task<bool> AwaitApprovalAsync(int waitSeconds, CancellationToken cancel = default) =>
        Project.Client.AwaitApprovalAsync(session, waitSeconds, cancel);

    /// <summary>F-031: signs the waiting session in with the owner's code; null once signed in, otherwise why not.</summary>
    public Task<string?> SubmitCodeAsync(string code, CancellationToken cancel = default) =>
        SignInWords.SubmitAsync(() => Project.Client.SubmitCodeAsync(session, code, cancel));

    /// <summary>F-031: the owner chose GitHub; returns its device sign-in.</summary>
    public Task<SignIn> UseGitHubAsync(CancellationToken cancel = default) =>
        Project.Client.UseGitHubAsync(session, cancel);

    /// <summary>The next item, or null when nothing waits.</summary>
    public Task<InterviewItem?> NextAsync(CancellationToken cancel = default) =>
        Project.Client.InterviewNextAsync(session, NextWaitSeconds, cancel);

    /// <summary>Sends a reply; keep <paramref name="replyId"/> to resend after a lost reply.</summary>
    public async Task<ReplyResult> ReplyAsync(InterviewItem item, string kind, string text, string replyId, CancellationToken cancel = default)
    {
        var r = await Project.Client.InterviewReplyAsync(session, item, kind, text, replyId, cancel).ConfigureAwait(false);
        Project.Poke();
        return r;
    }

    /// <summary>Releases the feature's lock (<c>interview.close</c>).</summary>
    public async ValueTask DisposeAsync()
    {
        try
        {
            using var quick = new CancellationTokenSource(TimeSpan.FromSeconds(3));
            await Project.Client.InterviewCloseAsync(session, quick.Token).ConfigureAwait(false);
        }
        catch (Exception e) when (e is EngineAwayException or RpcException or OperationCanceledException or BadResponseException)
        {
            // The engine releases the lock after 30 minutes without a call.
        }
    }
}
