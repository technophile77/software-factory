using System.Collections.ObjectModel;
using SoftwareFactory.Client.App;
using SoftwareFactory.Client.Core.Settings;
using SoftwareFactory.Client.Core.State;
using SoftwareFactory.Client.Core.Tests;

namespace SoftwareFactory.Client.Windows.Tests;

public sealed class ViewModelTests : IAsyncLifetime
{
    private readonly FakeProject _p = new();
    private readonly FakeProject _q = new();
    private FakeEngine _pe = null!;
    private FakeEngine _qe = null!;
    private readonly FakeIndex _index = new();
    private FactoryState _state = null!;

    public Task InitializeAsync()
    {
        _pe = new FakeEngine(_p.Handle);
        _qe = new FakeEngine(_q.Handle);
        _state = new FactoryState(_index, new TcpOpener(), TimeProvider.System, new LogBook(TimeProvider.System),
            new SessionTimings(TimeSpan.FromMilliseconds(50), TimeSpan.FromMilliseconds(50), TimeSpan.FromMilliseconds(100), 1), TimeSpan.FromMilliseconds(50));
        return Task.CompletedTask;
    }

    public async Task DisposeAsync()
    {
        await _state.DisposeAsync();
        await _pe.DisposeAsync();
        await _qe.DisposeAsync();
    }

    private static async Task Until(Func<bool> cond)
    {
        var end = DateTime.UtcNow.AddSeconds(10);
        while (!cond())
        {
            if (DateTime.UtcNow > end) throw new TimeoutException();
            await Task.Delay(20);
        }
    }

    [Fact]
    public async Task AllProjects_ListedWithTheirProjectAndTheFilterNarrowsEveryTab()
    {
        _p.Items["D-0001"] = ("decision", "Pick", true);
        _q.Items["D-0001"] = ("decision", "Other pick", true);
        _q.Activities["F-002"] = "waiting_for_owner";
        _index.Current = FakeIndex.Of(("P", _pe), ("Q", _qe));
        _state.Start();
        var vm = new MainViewModel(_state, TimeProvider.System, null, false);
        await Until(() => { vm.Refresh(); return vm.Inbox.Count == 3; });

        Assert.Equal(["P", "Q", "Q"], vm.Inbox.Select(r => r.Project).Order());
        Assert.Contains(vm.Inbox, r => r.IsQuestion && r.Id == "F-002");
        Assert.Equal("Inbox (3)", vm.InboxHeader);
        Assert.StartsWith("2 projects, 1 feature running, 3 items waiting", vm.Summary, StringComparison.Ordinal);

        vm.ProjectFilter = "P";
        Assert.Equal(["P"], vm.Inbox.Select(r => r.Project));
        Assert.Empty(vm.Status);
        Assert.Equal("P", vm.ProjectFilterSetting);
    }

    [Fact]
    public async Task TranscriptTab_IsShownOnlyWhenSwitchedOnAndSetsTheReadSpeed()
    {
        _index.Current = FakeIndex.Of(("P", _pe));
        var vm = new MainViewModel(_state, TimeProvider.System, null, false);
        vm.SelectedTab = MainViewModel.TranscriptTab;
        Assert.NotEqual(MainViewModel.TranscriptTab, vm.SelectedTab);
        vm.SelectedTab = MainViewModel.AgentsTab;
        Assert.False(_state.TranscriptFast);
        vm.TranscriptOn = true;
        Assert.True(_state.TranscriptFast);
        vm.SelectedTab = MainViewModel.TranscriptTab;
        Assert.Equal(MainViewModel.TranscriptTab, vm.SelectedTab);
        vm.TranscriptOn = false;
        Assert.Equal(MainViewModel.AgentsTab, vm.SelectedTab);
        Assert.False(_state.TranscriptFast);
        await Task.CompletedTask;
    }

    [Fact]
    public void Sync_AppendsWithoutClearingWhenOnlyNewLinesArrive()
    {
        var target = new ObservableCollection<string> { "a", "b" };
        var resets = 0;
        target.CollectionChanged += (_, e) => { if (e.Action == System.Collections.Specialized.NotifyCollectionChangedAction.Reset) resets++; };
        MainViewModel.Sync(target, ["a", "b", "c"], x => x);
        Assert.Equal(["a", "b", "c"], target);
        Assert.Equal(0, resets);
        MainViewModel.Sync(target, ["x"], x => x);
        Assert.Equal(["x"], target);
    }

    private async Task<MainViewModel> TwoItemInbox()
    {
        _p.Items["D-0001"] = ("decision", "First", true);
        _p.Items["D-0002"] = ("decision", "Second", true);
        _index.Current = FakeIndex.Of(("P", _pe));
        _state.Start();
        var vm = new MainViewModel(_state, TimeProvider.System, null, false);
        await Until(() => { vm.Refresh(); return vm.Inbox.Count == 2; });
        return vm;
    }

    [Fact]
    public async Task SelectingAnInboxRow_ShowsItInTheDecisionPane()
    {
        var vm = await TwoItemInbox();
        Assert.Null(vm.Details);

        vm.SelectedInbox = vm.Inbox.Single(r => r.Id == "D-0002");
        Assert.Equal("D-0002", Assert.IsType<ItemViewModel>(vm.Details).Id);

        vm.SelectedInbox = vm.Inbox.Single(r => r.Id == "D-0001");
        Assert.Equal("D-0001", Assert.IsType<ItemViewModel>(vm.Details).Id);
    }

    [Fact]
    public async Task Escape_EmptiesTheDecisionPaneAndKeepsTheSelection_AndARefreshDoesNotReopenIt()
    {
        var vm = await TwoItemInbox();
        var row = vm.Inbox.Single(r => r.Id == "D-0001");
        vm.SelectedInbox = row;
        Assert.NotNull(vm.Details);

        vm.CloseDetailsCommand.Execute(null);
        Assert.Null(vm.Details);
        Assert.Equal(row.Key, vm.SelectedInbox?.Key);

        vm.Refresh();
        Assert.Null(vm.Details);

        vm.OpenSelected();
        Assert.Equal("D-0001", Assert.IsType<ItemViewModel>(vm.Details).Id);
    }

    [Fact]
    public async Task ARefresh_KeepsTheOpenDecisionWhenTheSameRowIsSelectedAgain()
    {
        var vm = await TwoItemInbox();
        vm.SelectedInbox = vm.Inbox.Single(r => r.Id == "D-0001");
        var open = vm.Details;

        vm.Refresh();
        vm.SelectedInbox = vm.Inbox.Single(r => r.Id == "D-0001");

        Assert.Same(open, vm.Details);
    }

    [Fact]
    public async Task ThePaneSizes_StartEvenAndHoldWhatTheSplittersWrite()
    {
        var vm = await TwoItemInbox();
        Assert.Equal(new System.Windows.GridLength(1, System.Windows.GridUnitType.Star), vm.InboxListHeight);
        Assert.Equal(new System.Windows.GridLength(1, System.Windows.GridUnitType.Star), vm.DecisionHeight);
        Assert.Equal(new System.Windows.GridLength(260), vm.SidePaneWidth);

        var raised = new List<string?>();
        vm.PropertyChanged += (_, e) => raised.Add(e.PropertyName);
        vm.SidePaneWidth = new System.Windows.GridLength(320);
        Assert.Equal(320, vm.SidePaneWidth.Value);
        Assert.Equal([nameof(MainViewModel.SidePaneWidth)], raised);
    }

    [Fact]
    public void ThePanes_RoundTripGridLengthsFaithfully_AndBadValuesKeepTheCurrentSize()
    {
        var vm = new MainViewModel(_state, TimeProvider.System, null, false)
        {
            InboxListHeight = new System.Windows.GridLength(3, System.Windows.GridUnitType.Star),
            SidePaneWidth = new System.Windows.GridLength(410),
        };
        var saved = vm.Panes;
        Assert.Equal(new SizeSetting(3, true), saved.InboxList);
        Assert.Equal(new SizeSetting(410, false), saved.SidePane);

        var fresh = new MainViewModel(_state, TimeProvider.System, null, false) { Panes = saved };
        Assert.Equal(new System.Windows.GridLength(3, System.Windows.GridUnitType.Star), fresh.InboxListHeight);
        Assert.Equal(new System.Windows.GridLength(410), fresh.SidePaneWidth);
        Assert.Equal(new System.Windows.GridLength(1, System.Windows.GridUnitType.Star), fresh.DecisionHeight);

        fresh.Panes = new PaneSizes { SidePane = new SizeSetting(double.NaN, false), InboxList = new SizeSetting(-2, true) };
        Assert.Equal(new System.Windows.GridLength(410), fresh.SidePaneWidth);
        Assert.Equal(new System.Windows.GridLength(3, System.Windows.GridUnitType.Star), fresh.InboxListHeight);
    }
}
