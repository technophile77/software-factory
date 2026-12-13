using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using SoftwareFactory.Client.Core.Channel;
using SoftwareFactory.Client.Core.Interview;
using SoftwareFactory.Client.Core.State;

namespace SoftwareFactory.Client.App;

/// <summary>A choice button on an interview item.</summary>
public sealed record ChoiceButton(string Label, IRelayCommand Command);

/// <summary>
/// A feature's interview in the details pane (FR-5): opens the session, shows each
/// waiting item whole, and replies with F-018's reply kinds. Closing the pane releases
/// the feature's lock.
/// </summary>
public sealed class InterviewViewModel : ObservableObject, IAsyncDisposable
{
    private readonly ProjectSession _project;
    private InterviewSession? _session;
    private InterviewItem? _item;
    private InterviewChoice? _pending;
    private string? _replyId;
    private string _status = "Opening the interview";
    private string _itemText = string.Empty;
    private string _why = string.Empty;
    private string _about = string.Empty;
    private string _typed = string.Empty;
    private string _typedHint = string.Empty;
    private bool _typedVisible;
    private bool _resendVisible;
    private bool _takeoverVisible;
    private string _signInCode = string.Empty;
    private bool _signInVisible;
    private bool _codeVisible;
    private string _typedCode = string.Empty;
    private string _codeMessage = SignInWords.Prompt;
    private TaskCompletionSource<SignIn?>? _codeDone;

    public InterviewViewModel(ProjectSession project, string feature)
    {
        _project = project;
        Project = project.Name;
        Feature = feature;
        SendCommand = new AsyncRelayCommand(() => SendAsync(resend: false));
        ResendCommand = new AsyncRelayCommand(() => SendAsync(resend: true));
        TakeoverCommand = new AsyncRelayCommand(() => OpenAsync(takeover: true));
        OpenSignInCommand = new RelayCommand(OpenSignIn);
        NextCommand = new AsyncRelayCommand(NextAsync);
        SubmitCodeCommand = new AsyncRelayCommand(SubmitCodeAsync);
        UseGitHubCommand = new AsyncRelayCommand(UseGitHubAsync);
        _ = OpenAsync(takeover: false);
    }

    public string Project { get; }
    public string Feature { get; }
    public string Title => $"{Project} {Feature}: interview{(_item is null ? string.Empty : $" ({_item.Kind}{(_item.Type is null ? string.Empty : $", {_item.Type}")})")}";
    public ObservableCollection<ChoiceButton> Choices { get; } = [];
    public ObservableCollection<Section> Extra { get; } = [];
    public IAsyncRelayCommand SendCommand { get; }
    public IAsyncRelayCommand ResendCommand { get; }
    public IAsyncRelayCommand TakeoverCommand { get; }
    public IRelayCommand OpenSignInCommand { get; }
    public IAsyncRelayCommand NextCommand { get; }

    public string Status { get => _status; private set => SetProperty(ref _status, value); }
    public string ItemText { get => _itemText; private set => SetProperty(ref _itemText, value); }
    public string Why { get => _why; private set => SetProperty(ref _why, value); }
    public string About { get => _about; private set => SetProperty(ref _about, value); }
    public string Typed { get => _typed; set => SetProperty(ref _typed, value); }
    public string TypedHint { get => _typedHint; private set => SetProperty(ref _typedHint, value); }
    public bool TypedVisible { get => _typedVisible; private set => SetProperty(ref _typedVisible, value); }
    public bool ResendVisible { get => _resendVisible; private set => SetProperty(ref _resendVisible, value); }
    public bool TakeoverVisible { get => _takeoverVisible; private set => SetProperty(ref _takeoverVisible, value); }
    public string SignInCode { get => _signInCode; private set => SetProperty(ref _signInCode, value); }
    public bool SignInVisible { get => _signInVisible; private set => SetProperty(ref _signInVisible, value); }
    public IAsyncRelayCommand SubmitCodeCommand { get; }
    public IAsyncRelayCommand UseGitHubCommand { get; }
    /// <summary>F-031 FR-12: the code box, shown while the interview's sign-in takes a code.</summary>
    public bool CodeVisible { get => _codeVisible; private set => SetProperty(ref _codeVisible, value); }
    /// <summary>The code as typed; cleared once sent and never kept.</summary>
    public string TypedCode { get => _typedCode; set => SetProperty(ref _typedCode, value); }
    public string CodeMessage { get => _codeMessage; private set => SetProperty(ref _codeMessage, value); }

    private async Task OpenAsync(bool takeover)
    {
        TakeoverVisible = false;
        try
        {
            if (_session is not null) await _session.DisposeAsync();
            var (session, signIn) = await InterviewSession.OpenAsync(_project, Feature, takeover);
            _session = session;
            if (signIn is { ByCode: true })
            {
                _codeDone = new TaskCompletionSource<SignIn?>(TaskCreationOptions.RunContinuationsAsynchronously);
                CodeMessage = SignInWords.Prompt;
                CodeVisible = true;
                Status = "Sign in to answer.";
                signIn = await _codeDone.Task;
                CodeVisible = false;
                _codeDone = null;
            }
            if (signIn is not null)
            {
                SignInCode = signIn.UserCode;
                SignInVisible = true;
                Status = $"Sign in on GitHub with the code {signIn.UserCode} to answer.";
                while (!await session.AwaitApprovalAsync(120)) { }
                SignInVisible = false;
            }
            await NextAsync();
        }
        catch (RpcException e) when (e.Code == ChannelErrors.Busy)
        {
            // The skill's rule: a takeover ends the other session, so the owner confirms it first.
            Status = $"Another session has this interview open{(e.StartedAt is null ? string.Empty : $" since {DateTimeOffset.Parse(e.StartedAt, System.Globalization.CultureInfo.InvariantCulture).ToLocalTime():HH:mm}")}. Take it over? That ends the other session.";
            TakeoverVisible = true;
        }
        catch (Exception e) when (e is EngineAwayException or RpcException or BadResponseException)
        {
            Status = $"The interview couldn't be opened: {e.Message}";
        }
    }

    private async Task NextAsync()
    {
        if (_session is null) return;
        try
        {
            Status = "Getting the next item";
            Show(await _session.NextAsync());
        }
        catch (Exception e) when (e is EngineAwayException or RpcException or BadResponseException)
        {
            Status = $"The next item couldn't be read: {e.Message}";
        }
    }

    private void Show(InterviewItem? item)
    {
        _item = item;
        _pending = null;
        Choices.Clear();
        Extra.Clear();
        TypedVisible = false;
        ResendVisible = false;
        OnPropertyChanged(nameof(Title));
        if (item is null)
        {
            ItemText = Why = About = string.Empty;
            Status = "Nothing more waits for you in this interview.";
            return;
        }
        ItemText = item.Text;
        Why = item.Why;
        About = item.About ?? string.Empty;
        foreach (var s in item.Findings.Concat(item.Advice).Concat(item.Sources)) Extra.Add(s);
        var choices = InterviewChoices.For(item, _project.Snapshot.Status?.Capabilities.Contains("advisor") ?? false);
        foreach (var c in choices) Choices.Add(new ChoiceButton(c.Label, new AsyncRelayCommand(() => PickAsync(c))));
        Status = choices.Count == 0 ? "This item's kind isn't known to the app, so it can't be answered here." : "Your answer:";
    }

    private Task PickAsync(InterviewChoice c)
    {
        _pending = c;
        _replyId = null;
        if (c.NeedsText || c.Kind == "more_info")
        {
            Typed = string.Empty;
            TypedHint = c.Kind switch
            {
                "more_info" => "What should the analyst look into? Leave it empty for nothing specific.",
                "reopen_sources" => "Which spec refs should the analyst ask about?",
                _ when c.TextPrefix is not null => "Type what you have in mind.",
                _ => "Type your answer.",
            };
            TypedVisible = true;
            return Task.CompletedTask;
        }
        return SendAsync(resend: false);
    }

    private async Task SendAsync(bool resend)
    {
        if (_session is null || _item is null || _pending is null) return;
        var text = InterviewChoices.ReplyText(_pending, Typed);
        if (text is null)
        {
            Status = "Nothing was typed, so nothing was sent.";
            return;
        }
        if (!resend) _replyId = Guid.NewGuid().ToString("N");
        try
        {
            Status = "Sending your reply";
            var r = await _session.ReplyAsync(_item, _pending.Kind, text, _replyId!);
            ResendVisible = false;
            if (r.Next is not null) Show(r.Next);
            else await NextAsync();
        }
        catch (EngineAwayException)
        {
            Status = "The connection was lost while sending. The reply may already be recorded.";
            ResendVisible = true;
        }
        catch (RpcException e) when (e.Code == ChannelErrors.Stale)
        {
            Status = "This item changed since it was shown; here is the new version. Nothing was recorded.";
            await NextAsync();
        }
        catch (RpcException e)
        {
            Status = $"The engine refused: {e.Message}";
        }
    }

    // Only the contract's fixed address, and only on the owner's click (SR-1).
    private async Task SubmitCodeAsync()
    {
        var typed = new string(TypedCode.Where(c => !char.IsWhiteSpace(c)).ToArray());
        TypedCode = string.Empty;
        if (_session is null || _codeDone is null) return;
        if (!SignIn.IsCode(typed))
        {
            CodeMessage = "A code is the 6 digits your authenticator app shows.";
            return;
        }
        try
        {
            var failed = await _session.SubmitCodeAsync(typed);
            if (failed is null) _codeDone.TrySetResult(null);
            else CodeMessage = failed;
        }
        catch (Exception e) when (e is EngineAwayException or System.IO.IOException or BadResponseException or RpcException)
        {
            CodeMessage = "The engine didn't answer; try again.";
        }
    }

    private async Task UseGitHubAsync()
    {
        if (_session is null || _codeDone is null) return;
        try
        {
            _codeDone.TrySetResult(await _session.UseGitHubAsync());
        }
        catch (Exception e) when (e is EngineAwayException or System.IO.IOException or BadResponseException or RpcException)
        {
            CodeMessage = "GitHub's sign-in couldn't start; try again.";
        }
    }

    private static void OpenSignIn() =>
        System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(SignIn.DeviceUri) { UseShellExecute = true });

    public async ValueTask DisposeAsync()
    {
        if (_session is not null) await _session.DisposeAsync();
        _session = null;
    }
}
