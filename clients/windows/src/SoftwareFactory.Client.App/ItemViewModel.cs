using System.Collections.ObjectModel;
using System.Text.RegularExpressions;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using SoftwareFactory.Client.Core.Channel;
using SoftwareFactory.Client.Core.State;

namespace SoftwareFactory.Client.App;

/// <summary>One action button: the engine's cleaned label and its checked wire id.</summary>
public sealed record ActionButton(string Label, string Action, IRelayCommand Command);

/// <summary>
/// An inbox item opened in the details pane (FR-4): every section, then private detail,
/// then the actions, answered as the console answers (F-021 FR-3 to FR-8, F-027).
/// </summary>
public sealed partial class ItemViewModel : ObservableObject
{
    private readonly ProjectSession _project;
    private InboxItem? _item;
    private string _status = "Getting the item";
    private string _note = string.Empty;
    private string _noteHint = string.Empty;
    private bool _noteVisible;
    private bool _noteRequired;
    private string? _pendingAction;
    private string? _replyId;
    private bool _resendVisible;
    private string _confirmWords = string.Empty;
    private string _confirmCode = string.Empty;
    private bool _confirmVisible;
    private string _resultText = string.Empty;
    private bool _busy;
    private bool _hasSessionLog;
    private bool _sessionLogVisible;
    private string _sessionLog = string.Empty;
    private long? _logNext;

    public ItemViewModel(ProjectSession project, string id)
    {
        _project = project;
        Project = project.Name;
        Id = id;
        SendCommand = new AsyncRelayCommand(SendPendingAsync, () => !_busy);
        ResendCommand = new AsyncRelayCommand(() => SendAsync(_pendingAction!, resend: true), () => !_busy);
        ConfirmCommand = new AsyncRelayCommand(ConfirmAsync, () => !_busy);
        ReloadCommand = new AsyncRelayCommand(LoadAsync);
        OpenLogCommand = new AsyncRelayCommand(() => LoadLogAsync(0));
        MoreLogCommand = new AsyncRelayCommand(() => LoadLogAsync(_logNext ?? 0), () => _logNext is not null);
        _ = LoadAsync();
    }

    public string Project { get; }
    public string Id { get; }
    public string Title => $"{Project} {Id}{(_item is null ? string.Empty : $" ({_item.Kind})")}";
    public ObservableCollection<Section> Sections { get; } = [];
    public ObservableCollection<Section> Private { get; } = [];
    public ObservableCollection<ActionButton> Actions { get; } = [];
    public IAsyncRelayCommand SendCommand { get; }
    public IAsyncRelayCommand ResendCommand { get; }
    public IAsyncRelayCommand ConfirmCommand { get; }
    public IAsyncRelayCommand ReloadCommand { get; }
    public IAsyncRelayCommand OpenLogCommand { get; }
    public IAsyncRelayCommand MoreLogCommand { get; }

    /// <summary>F-032 FR-8: the item keeps its session's log and the engine can serve it.</summary>
    public bool HasSessionLog { get => _hasSessionLog; private set => SetProperty(ref _hasSessionLog, value); }
    public bool SessionLogVisible { get => _sessionLogVisible; private set => SetProperty(ref _sessionLogVisible, value); }
    /// <summary>The agent's and its tools' own text, cleaned and shown as plain text only (F-032 SR-3).</summary>
    public string SessionLog { get => _sessionLog; private set => SetProperty(ref _sessionLog, value); }

    public string Status { get => _status; private set => SetProperty(ref _status, value); }
    public string Note { get => _note; set => SetProperty(ref _note, value); }
    public string NoteHint { get => _noteHint; private set => SetProperty(ref _noteHint, value); }
    public bool NoteVisible { get => _noteVisible; private set => SetProperty(ref _noteVisible, value); }
    public bool ResendVisible { get => _resendVisible; private set => SetProperty(ref _resendVisible, value); }
    public string ConfirmWords { get => _confirmWords; private set => SetProperty(ref _confirmWords, value); }
    public string ConfirmCode { get => _confirmCode; set => SetProperty(ref _confirmCode, value); }
    public bool ConfirmVisible { get => _confirmVisible; private set => SetProperty(ref _confirmVisible, value); }
    public string ResultText { get => _resultText; private set => SetProperty(ref _resultText, value); }
    public bool HasPrivate => Private.Count > 0;

    private bool Busy
    {
        set
        {
            _busy = value;
            SendCommand.NotifyCanExecuteChanged();
            ResendCommand.NotifyCanExecuteChanged();
            ConfirmCommand.NotifyCanExecuteChanged();
        }
    }

    private async Task LoadAsync()
    {
        try
        {
            Status = "Getting the item";
            var item = await _project.ShowAsync(Id);
            _item = item;
            Sections.Clear();
            foreach (var s in item.Sections) Sections.Add(s);
            Private.Clear();
            foreach (var s in item.Private) Private.Add(s);
            Actions.Clear();
            foreach (var a in item.Actions) Actions.Add(new ActionButton(a.Label, a.Action, new RelayCommand(() => Pick(a.Action))));
            OnPropertyChanged(nameof(Title));
            OnPropertyChanged(nameof(HasPrivate));
            HasSessionLog = _project.CanShowSessionLog && item.Private.Any(p => p.Name == "Session log" && p.Text.Contains("Kept in:", StringComparison.Ordinal));
            Status = item.Actions.Count == 0 ? "This item takes no action here." : "Your answer:";
        }
        catch (Exception e) when (e is EngineAwayException or RpcException or BadResponseException)
        {
            Status = $"The item couldn't be read: {e.Message}";
        }
    }

    /// <summary>F-032 FR-8: the kept session log, a page at a time; the first page replaces what was shown.</summary>
    private async Task LoadLogAsync(long offset)
    {
        try
        {
            var page = await _project.SessionLogAsync(Id, offset);
            var head = $"Entries {offset + 1} to {offset + page.Entries.Count} of {page.Total}";
            var text = string.Join(Environment.NewLine + Environment.NewLine, page.Entries);
            SessionLog = offset == 0 ? $"{head}{Environment.NewLine}{Environment.NewLine}{text}" : $"{SessionLog}{Environment.NewLine}{Environment.NewLine}{head}{Environment.NewLine}{Environment.NewLine}{text}";
            _logNext = page.Next;
            SessionLogVisible = true;
        }
        catch (Exception e) when (e is EngineAwayException or RpcException or BadResponseException)
        {
            SessionLog = $"The session log couldn't be read: {e.Message}";
            SessionLogVisible = true;
        }
        MoreLogCommand.NotifyCanExecuteChanged();
    }

    /// <summary>
    /// Picks an action: the ones that take the owner's words show the note box first,
    /// as the console asks for them; the rest are sent at once.
    /// </summary>
    private void Pick(string action)
    {
        _pendingAction = action;
        _replyId = null;
        ResendVisible = false;
        ConfirmVisible = false;
        ResultText = string.Empty;
        var label = Actions.FirstOrDefault(a => a.Action == action)?.Label ?? string.Empty;
        (NoteVisible, _noteRequired, NoteHint) = action switch
        {
            "changes" => (true, true, "What should change?"),
            "research" => (true, true, "What should be researched?"),
            "overrule" => (true, true, "Type your own answer:"),
            _ when action.StartsWith("overrule:", StringComparison.Ordinal) || action.StartsWith("revert:", StringComparison.Ordinal)
                => (true, false, "Add a note for the record and the precedent (optional):"),
            "reject" when _item?.Kind == "spec" => (true, false, "Why? The analyst starts the interview again with your reason (optional):"),
            _ when (action.StartsWith("choose:", StringComparison.Ordinal) || action.StartsWith("step:", StringComparison.Ordinal)) && SendsTo().Match(label) is { Success: true } m
                => (true, false, $"Add a note for {m.Groups[1].Value} (optional):"),
            _ => (false, false, string.Empty),
        };
        if (!NoteVisible) _ = SendAsync(action, resend: false);
    }

    private Task SendPendingAsync()
    {
        if (_pendingAction is null) return Task.CompletedTask;
        if (_noteRequired && string.IsNullOrWhiteSpace(Note))
        {
            ResultText = "Nothing was typed, so nothing was sent.";
            return Task.CompletedTask;
        }
        return SendAsync(_pendingAction, resend: false);
    }

    private async Task SendAsync(string action, bool resend)
    {
        if (_item is null) return;
        if (!resend) _replyId = Guid.NewGuid().ToString("N");
        Busy = true;
        try
        {
            var note = NoteVisible && !string.IsNullOrWhiteSpace(Note) ? Note.Trim() : null;
            var r = await _project.AnswerAsync(Id, _item.Rev, action, note, _replyId!);
            ResendVisible = false;
            Show(r);
        }
        catch (EngineAwayException)
        {
            // Never resent on its own (F-018 FR-13): the owner decides, and a resend carries the same reply id.
            ResultText = "The connection was lost while sending. The answer may already be recorded.";
            ResendVisible = true;
        }
        catch (RpcException e)
        {
            ResultText = $"The engine refused: {e.Message}";
        }
        finally
        {
            Busy = false;
        }
    }

    private async Task ConfirmAsync()
    {
        if (_item is null) return;
        Busy = true;
        try
        {
            var code = ConfirmCode.Trim().ToUpperInvariant();
            Show(await _project.ConfirmAsync(Id, _item.Rev, string.IsNullOrEmpty(code) ? "-" : code[..Math.Min(code.Length, 16)]));
        }
        catch (Exception e) when (e is EngineAwayException or RpcException)
        {
            ResultText = $"The code couldn't be sent: {e.Message}";
        }
        finally
        {
            Busy = false;
        }
    }

    private void Show(AnswerResult r)
    {
        ConfirmVisible = r is AnswerResult.Confirm;
        if (r is AnswerResult.Confirm c)
        {
            ConfirmWords = c.Words;
            ConfirmCode = string.Empty;
            ResultText = $"To confirm, type the code {c.Code} and press Confirm.{(c.ExpiresAt is { } t ? $" It is good until {t.ToLocalTime():HH:mm}." : string.Empty)}";
            return;
        }
        ResultText = AnswerWords.For(r) + (r is AnswerResult.Already { Action: { } a } ? $" ({a})" : string.Empty);
        NoteVisible = false;
        if (r is AnswerResult.Changed) _ = LoadAsync();
    }

    [GeneratedRegex(@"\bsend (?:it|the failures|the spec back) to (the [a-z]+(?: [a-z]+)?)", RegexOptions.IgnoreCase)]
    private static partial Regex SendsTo();
}
