using System.Collections.ObjectModel;
using System.Globalization;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using SoftwareFactory.Client.Core.Channel;
using SoftwareFactory.Client.Core.Settings;
using SoftwareFactory.Client.Core.State;
using SoftwareFactory.Client.Core.Text;

namespace SoftwareFactory.Client.App;

/// <summary>The window's state: every tab's rows, built from <see cref="FactoryState"/> snapshots.</summary>
public sealed class MainViewModel : ObservableObject
{
    /// <summary>The project filter's "every project" entry.</summary>
    public const string AllProjects = "All projects";

    public const int StatusTab = 0, InboxTab = 1, AgentsTab = 2, TranscriptTab = 3, LogTab = 4;

    private readonly FactoryState _state;
    private readonly TimeProvider _time;
    private string _engineLine = string.Empty;
    private string _summary = string.Empty;
    private string _projectFilter = AllProjects;
    private bool _transcriptOn;
    private int _selectedTab;
    private AgentRow? _selectedAgent;
    private InboxRow? _selectedInbox;
    private object? _details;
    private string? _openKey;
    private bool _refreshing;
    private GridLength _inboxListHeight = new(1, GridUnitType.Star);
    private GridLength _decisionHeight = new(1, GridUnitType.Star);
    private GridLength _sidePaneWidth = new(260);
    private GridLength _sideFeaturesHeight = new(1, GridUnitType.Star);
    private GridLength _sideAgentsHeight = new(1, GridUnitType.Star);
    private string _skippedLine = string.Empty;
    private string _inboxHeader = "Inbox";
    private string _agentsHeader = "Agents";
    private string _logHeader = "Log";
    private int _logSeen;
    private int _waitingCount;

    public MainViewModel(FactoryState state, TimeProvider time, string? projectFilter, bool transcriptOn)
    {
        _state = state ?? throw new ArgumentNullException(nameof(state));
        _time = time;
        _projectFilter = projectFilter ?? AllProjects;
        _transcriptOn = transcriptOn;
        OpenSelectedCommand = new RelayCommand(OpenSelected);
        CloseDetailsCommand = new RelayCommand(CloseDetails);
        RefreshCommand = new RelayCommand(() => _state.RefreshNow());
        ToggleTranscriptCommand = new RelayCommand(() => TranscriptOn = !TranscriptOn);
        OpenSignInCommand = new RelayCommand(() => System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(Core.Channel.SignIn.DeviceUri) { UseShellExecute = true }));
        SelectTabCommand = new RelayCommand<string>(t => SelectedTab = int.Parse(t!, CultureInfo.InvariantCulture));
        SubmitCodeCommand = new AsyncRelayCommand(SubmitCodeAsync);
        UseGitHubCommand = new AsyncRelayCommand(UseGitHubAsync);
        ProjectFilters.Add(AllProjects);
    }

    public FactoryState State => _state;

    public ObservableCollection<StatusRow> Status { get; } = [];
    public ObservableCollection<InboxRow> Inbox { get; } = [];
    public ObservableCollection<AgentRow> Agents { get; } = [];
    public ObservableCollection<TranscriptRow> Transcript { get; } = [];
    public ObservableCollection<LogRow> Log { get; } = [];
    public ObservableCollection<string> ProjectFilters { get; } = [];
    public ObservableCollection<string> ProjectLines { get; } = [];
    public ObservableCollection<string> SideFeatures { get; } = [];
    public ObservableCollection<string> SideAgents { get; } = [];

    public RelayCommand OpenSelectedCommand { get; }
    public RelayCommand CloseDetailsCommand { get; }
    public RelayCommand RefreshCommand { get; }
    public RelayCommand ToggleTranscriptCommand { get; }
    public RelayCommand<string> SelectTabCommand { get; }

    /// <summary>Opens GitHub's device sign-in page, the contract's fixed address, only on the owner's click (FR-11, SR-1).</summary>
    public RelayCommand OpenSignInCommand { get; }

    private bool _signInNeeded;

    /// <summary>True while any project waits for the owner's GitHub sign-in.</summary>
    public bool SignInNeeded { get => _signInNeeded; private set => SetProperty(ref _signInNeeded, value); }

    private bool _codeNeeded;
    private string _typedCode = string.Empty;
    private string _codeMessage = SignInWords.Prompt;

    /// <summary>F-031 FR-12: true while a project waits for the owner's authenticator code (or GitHub).</summary>
    public bool CodeNeeded { get => _codeNeeded; private set => SetProperty(ref _codeNeeded, value); }

    /// <summary>The code as typed; cleared once sent, and never kept anywhere else.</summary>
    public string TypedCode { get => _typedCode; set => SetProperty(ref _typedCode, value); }

    /// <summary>The prompt, or why the last code didn't sign in, in the app's own words.</summary>
    public string CodeMessage { get => _codeMessage; private set => SetProperty(ref _codeMessage, value); }

    public IAsyncRelayCommand SubmitCodeCommand { get; }
    public IAsyncRelayCommand UseGitHubCommand { get; }

    /// <summary>One sign-in at a time (F-030 FR-11): the first project waiting for a code.</summary>
    private ProjectSession? WaitingForCode() =>
        _state.Projects.FirstOrDefault(p => p.Snapshot is { State: ProjectConnection.SignInNeeded, SignIn.ByCode: true });

    private async Task SubmitCodeAsync()
    {
        var typed = TypedCode;
        TypedCode = string.Empty;
        var p = WaitingForCode();
        if (p is null) return;
        try
        {
            var failed = await p.SubmitCodeAsync(typed);
            CodeMessage = failed ?? SignInWords.Prompt;
        }
        catch (Exception e) when (e is EngineAwayException or System.IO.IOException or BadResponseException or RpcException)
        {
            CodeMessage = "The engine didn't answer; try again.";
        }
    }

    private async Task UseGitHubAsync()
    {
        var p = WaitingForCode();
        if (p is null) return;
        try
        {
            await p.UseGitHubAsync();
            CodeMessage = SignInWords.Prompt;
        }
        catch (Exception e) when (e is EngineAwayException or System.IO.IOException or BadResponseException or RpcException)
        {
            CodeMessage = "GitHub's sign-in couldn't start; try again.";
        }
    }

    /// <summary>The engine's state in the app's words: connected, or the reconnect countdown (FR-9).</summary>
    public string EngineLine { get => _engineLine; private set => SetProperty(ref _engineLine, value); }

    /// <summary>"3 projects, 2 features running, 1 item waiting".</summary>
    public string Summary { get => _summary; private set => SetProperty(ref _summary, value); }

    public string InboxHeader { get => _inboxHeader; private set => SetProperty(ref _inboxHeader, value); }
    public string AgentsHeader { get => _agentsHeader; private set => SetProperty(ref _agentsHeader, value); }
    public string LogHeader { get => _logHeader; private set => SetProperty(ref _logHeader, value); }

    /// <summary>"(37 earlier lines not shown)" when the engine dropped lines before the app read them.</summary>
    public string SkippedLine { get => _skippedLine; private set => SetProperty(ref _skippedLine, value); }

    /// <summary>How many things wait on the owner, for the tray icon's dot.</summary>
    public int WaitingCount { get => _waitingCount; private set => SetProperty(ref _waitingCount, value); }

    public string ProjectFilter
    {
        get => _projectFilter;
        set
        {
            if (SetProperty(ref _projectFilter, string.IsNullOrEmpty(value) ? AllProjects : value)) Refresh();
        }
    }

    /// <summary>The project filter as settings keep it: null for all.</summary>
    public string? ProjectFilterSetting => _projectFilter == AllProjects ? null : _projectFilter;

    public bool TranscriptOn
    {
        get => _transcriptOn;
        set
        {
            if (!SetProperty(ref _transcriptOn, value)) return;
            if (!value && SelectedTab == TranscriptTab) SelectedTab = AgentsTab;
            UpdateTranscriptSpeed();
        }
    }

    public int SelectedTab
    {
        get => _selectedTab;
        set
        {
            if (value == TranscriptTab && !TranscriptOn) return;
            if (!SetProperty(ref _selectedTab, value)) return;
            if (value == LogTab) _logSeen = Log.Count;
            UpdateTranscriptSpeed();
            Refresh();
        }
    }

    public AgentRow? SelectedAgent
    {
        get => _selectedAgent;
        set
        {
            if (SetProperty(ref _selectedAgent, value)) RefreshTranscript();
        }
    }

    /// <summary>
    /// The highlighted Inbox row. Choosing a different row (click or arrow keys) shows it in the decision
    /// pane at once, as Enter does; the refresh that re-selects the same row, or that briefly clears the
    /// selection while rows are replaced, never reopens or closes anything.
    /// </summary>
    public InboxRow? SelectedInbox
    {
        get => _selectedInbox;
        set
        {
            var old = _selectedInbox;
            if (!SetProperty(ref _selectedInbox, value)) return;
            if (!_refreshing && value is not null && value.Key != old?.Key && value.Key != _openKey) OpenSelected();
        }
    }

    /// <summary>
    /// Height of the Inbox list above the splitter. The splitter writes it back when dragged; it is kept
    /// here, not in the window, so that <see cref="Panes"/> can save and restore it (F-030 FR-13).
    /// </summary>
    public GridLength InboxListHeight { get => _inboxListHeight; set => SetProperty(ref _inboxListHeight, value); }

    /// <summary>Height of the decision pane below the Inbox list; see <see cref="InboxListHeight"/>.</summary>
    public GridLength DecisionHeight { get => _decisionHeight; set => SetProperty(ref _decisionHeight, value); }

    /// <summary>Width of the side pane (Features and Agents) on the right; see <see cref="InboxListHeight"/>.</summary>
    public GridLength SidePaneWidth { get => _sidePaneWidth; set => SetProperty(ref _sidePaneWidth, value); }

    /// <summary>Height of the side pane's Features list; see <see cref="InboxListHeight"/>.</summary>
    public GridLength SideFeaturesHeight { get => _sideFeaturesHeight; set => SetProperty(ref _sideFeaturesHeight, value); }

    /// <summary>Height of the side pane's Agents list; see <see cref="InboxListHeight"/>.</summary>
    public GridLength SideAgentsHeight { get => _sideAgentsHeight; set => SetProperty(ref _sideAgentsHeight, value); }

    /// <summary>
    /// The five splitter-set sizes as the settings file keeps them. Setting it applies every size that is
    /// present and leaves the others as they are; Auto sizes are not saved.
    /// </summary>
    /// <example>After <c>vm.Panes = new PaneSizes { SidePane = new SizeSetting(320, false) }</c>, <c>vm.SidePaneWidth</c> is 320 pixels.</example>
    public PaneSizes Panes
    {
        get => new()
        {
            InboxList = ToSetting(InboxListHeight),
            Decision = ToSetting(DecisionHeight),
            SidePane = ToSetting(SidePaneWidth),
            SideFeatures = ToSetting(SideFeaturesHeight),
            SideAgents = ToSetting(SideAgentsHeight),
        };
        set
        {
            ArgumentNullException.ThrowIfNull(value);
            var v = value.Sanitized();
            if (ToLength(v.InboxList) is { } a) InboxListHeight = a;
            if (ToLength(v.Decision) is { } b) DecisionHeight = b;
            if (ToLength(v.SidePane) is { } c) SidePaneWidth = c;
            if (ToLength(v.SideFeatures) is { } d) SideFeaturesHeight = d;
            if (ToLength(v.SideAgents) is { } e) SideAgentsHeight = e;
        }
    }

    private static SizeSetting? ToSetting(GridLength l) => l.GridUnitType switch
    {
        GridUnitType.Star => new SizeSetting(l.Value, true),
        GridUnitType.Pixel => new SizeSetting(l.Value, false),
        _ => null,
    };

    private static GridLength? ToLength(SizeSetting? s) =>
        s is null ? null : new GridLength(s.Value, s.Star ? GridUnitType.Star : GridUnitType.Pixel);

    /// <summary>The open item or interview, or null when the details pane is closed.</summary>
    public object? Details
    {
        get => _details;
        set
        {
            var old = _details;
            if (!SetProperty(ref _details, value)) return;
            if (old is IAsyncDisposable d) _ = d.DisposeAsync().AsTask();
        }
    }

    /// <summary>Opens the selected Inbox row in the details pane.</summary>
    public void OpenSelected()
    {
        if (SelectedInbox is { } row) Open(row.Project, row.Id, row.IsQuestion);
    }

    /// <summary>Opens an item or a feature's interview (also from a notification).</summary>
    public void Open(string project, string id, bool isQuestion)
    {
        var session = _state.Project(project);
        if (session is null) return;
        SelectedTab = InboxTab;
        _openKey = $"{project}\0{id}";
        Details = isQuestion ? new InterviewViewModel(session, id) : new ItemViewModel(session, id);
    }

    /// <summary>Empties the decision pane (Escape or its Close button); the Inbox selection stays so Enter can open it again.</summary>
    private void CloseDetails()
    {
        _openKey = null;
        Details = null;
    }

    private void UpdateTranscriptSpeed() =>
        _state.TranscriptFast = TranscriptOn && SelectedTab is AgentsTab or TranscriptTab;

    private bool Shown(string project) => _projectFilter == AllProjects || _projectFilter == project;

    /// <summary>Rebuilds every tab from the latest snapshots; called on the UI thread.</summary>
    public void Refresh()
    {
        var now = _time.GetUtcNow();
        var engine = _state.Engine;
        EngineLine = engine.State switch
        {
            EngineConnection.Starting => "Looking for the engine",
            EngineConnection.Running => "Connected",
            EngineConnection.Away => $"{(engine.EverRan ? "Engine away" : "The engine isn't running")}: reconnecting in {Seconds(engine.RetryAt, now)} (attempt {engine.Attempt})",
            EngineConnection.Refused => $"Not connected: {engine.Detail}. Trying again in {Seconds(engine.RetryAt, now)}",
            _ => string.Empty,
        };

        var projects = _state.Projects;
        Sync(ProjectFilters, [AllProjects, .. projects.Select(p => p.Name)], s => s);
        if (_projectFilter != AllProjects && !ProjectFilters.Contains(_projectFilter)) ProjectFilters.Add(_projectFilter);

        var snaps = projects.Select(p => p.Snapshot).ToList();
        Sync(ProjectLines, snaps.Select(s => ProjectLine(s, now)).ToList(), s => s);
        SignInNeeded = snaps.Any(s => s.State == ProjectConnection.SignInNeeded && s.SignIn is { ByCode: false });
        CodeNeeded = snaps.Any(s => s.State == ProjectConnection.SignInNeeded && s.SignIn is { ByCode: true });

        var shown = snaps.Where(s => Shown(s.Name)).ToList();
        var status = shown.SelectMany(s => (s.Status?.Features ?? []).Select(f =>
            new StatusRow(Mark(s), f.Id, Words.Stage(f.Stage), Words.Activity(f.Activity), f.ActiveAgents))).ToList();
        Sync(Status, status, r => $"{r.Project}\0{r.Feature}");

        var inbox = shown.SelectMany(s =>
                s.Inbox.Select(i => new InboxRow(s.Name, i.Id, i.Review ? "review" : i.Kind, i.Title, i.Feature ?? string.Empty, i.Priority, i.Blocking, i.Rev, false))
                .Concat((s.Status?.Features ?? []).Where(f => f.Activity == "waiting_for_owner")
                    .Select(f => new InboxRow(s.Name, f.Id, "question", "The analyst waits for your answer", f.Id, string.Empty, true, 0, true))))
            .OrderByDescending(r => r.Blocking).ThenByDescending(r => r.Kind == "review").ThenBy(r => r.Project, StringComparer.OrdinalIgnoreCase)
            .ToList();
        var selectedInbox = SelectedInbox?.Key;
        _refreshing = true;
        try
        {
            Sync(Inbox, inbox, r => $"{r.Key}\0{r.Rev}\0{r.Title}");
            if (selectedInbox is not null) SelectedInbox = Inbox.FirstOrDefault(r => r.Key == selectedInbox);
        }
        finally { _refreshing = false; }
        InboxHeader = inbox.Count == 0 ? "Inbox" : $"Inbox ({inbox.Count})";
        WaitingCount = snaps.Sum(s => FactoryState.WaitingOf(s).Count());

        var agents = shown.SelectMany(s => s.Agents.Select(a => new AgentRow(
            s.Name, a.Run, a.Feature, a.Role,
            a.StartedAt is { } t ? Words.Duration(now - t) : string.Empty,
            a.CostUsd is { } c ? c.ToString("$0.00", CultureInfo.InvariantCulture) : string.Empty,
            a.Ended ? "ended" : "running"))).ToList();
        var selectedAgent = SelectedAgent?.Key;
        Sync(Agents, agents, r => $"{r.Key}\0{r.RunTime}\0{r.Spend}\0{r.State}");
        SelectedAgent = Agents.FirstOrDefault(r => r.Key == selectedAgent) ?? Agents.LastOrDefault(r => r.State == "running") ?? Agents.LastOrDefault();
        AgentsHeader = agents.Count == 0 ? "Agents" : $"Agents ({agents.Count})";
        if (!snaps.Any(s => s.CanShowAgents) && snaps.Count > 0) AgentsHeader = "Agents";

        Sync(SideFeatures, snaps.SelectMany(s => (s.Status?.Features ?? []).Select(f => $"{s.Name} {f.Id}: {Words.Stage(f.Stage)}")).ToList(), x => x);
        Sync(SideAgents, snaps.SelectMany(s => s.Agents.Select(a => $"{s.Name} {a.Feature} {a.Role}{(a.Ended ? " (ended)" : "")}")).ToList(), x => x);

        var running = snaps.Sum(s => s.Status?.Features.Count ?? 0);
        Summary = $"{Plural(snaps.Count, "project")}, {Plural(running, "feature")} running, {Plural(inbox.Count, "item")} waiting";

        var log = _state.Log.Snapshot();
        if (log.Count != Log.Count || (log.Count > 0 && Log.Count > 0 && Log[^1].Text != log[^1].Text))
        {
            Sync(Log, log.Select(l => new LogRow(l.At.ToString("HH:mm:ss", CultureInfo.CurrentCulture), l.Project, l.Text)).ToList(), r => $"{r.Time}{r.Project}{r.Text}");
        }
        if (SelectedTab == LogTab) _logSeen = Log.Count;
        LogHeader = Log.Count > _logSeen ? $"Log ({Log.Count - _logSeen})" : "Log";
        RefreshTranscript();
    }

    private void RefreshTranscript()
    {
        if (SelectedAgent is not { } a || _state.Project(a.Project) is not { } p)
        {
            Sync(Transcript, [], r => r.Text);
            SkippedLine = string.Empty;
            return;
        }
        var lines = p.Transcript(a.Run).Select(e => new TranscriptRow(e.At?.ToLocalTime().ToString("HH:mm:ss", CultureInfo.CurrentCulture) ?? string.Empty, e.Kind == "tool" ? "tool" : string.Empty, e.Text)).ToList();
        Sync(Transcript, lines, r => $"{r.Time}{r.Text}");
        SkippedLine = p.SkippedLines > 0 ? $"({p.SkippedLines} earlier lines not shown)" : string.Empty;
    }

    private static string ProjectLine(ProjectSnapshot s, DateTimeOffset now) => s.State switch
    {
        ProjectConnection.Connecting => $"{s.Name}: connecting",
        ProjectConnection.Connected => $"{s.Name}: connected",
        ProjectConnection.Away => $"{s.Name}: engine away, reconnecting in {Seconds(s.RetryAt, now)} (attempt {s.Attempt}){(s.Stale ? " (stale)" : "")}",
        ProjectConnection.SignInNeeded when s.SignIn is { ByCode: true } => $"{s.Name}: sign in to see this project (a code from your authenticator app, or GitHub)",
        ProjectConnection.SignInNeeded => $"{s.Name}: sign in to see this project (code {s.SignIn?.UserCode})",
        ProjectConnection.Held => $"{s.Name}: on hold: {s.Detail}",
        ProjectConnection.Refused => $"{s.Name}: not connected: {s.Detail}",
        ProjectConnection.Stopped => $"{s.Name}: stopped",
        _ => s.Name,
    };

    private static string Mark(ProjectSnapshot s) => s.Stale ? $"{s.Name} (stale)" : s.Name;

    private static string Seconds(DateTimeOffset? at, DateTimeOffset now) =>
        at is { } t ? $"{Math.Max(0, (int)Math.Ceiling((t - now).TotalSeconds))}s" : "a moment";

    private static string Plural(int n, string word) => n == 1 ? $"1 {word}" : $"{n} {word}s";

    /// <summary>Makes <paramref name="target"/> equal <paramref name="items"/>, touching it only when they differ, so selection and scroll survive a refresh.</summary>
    internal static void Sync<T>(ObservableCollection<T> target, IReadOnlyList<T> items, Func<T, string> key)
    {
        if (target.Count == items.Count && target.Select(key).SequenceEqual(items.Select(key), StringComparer.Ordinal)) return;
        // Appending is the common case for the log and transcript: keep what is there.
        if (items.Count > target.Count && target.Select(key).SequenceEqual(items.Take(target.Count).Select(key), StringComparer.Ordinal))
        {
            foreach (var i in items.Skip(target.Count)) target.Add(i);
            return;
        }
        target.Clear();
        foreach (var i in items) target.Add(i);
    }
}
