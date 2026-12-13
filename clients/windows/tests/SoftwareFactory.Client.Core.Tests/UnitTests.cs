using System.Text;
using SoftwareFactory.Client.Core.Channel;
using SoftwareFactory.Client.Core.Interview;
using SoftwareFactory.Client.Core.State;
using SoftwareFactory.Client.Core.Text;

namespace SoftwareFactory.Client.Core.Tests;

public class EngineTextTests
{
    [Theory]
    [InlineData("\u001b[31mred\u001b[0m", "red")]
    [InlineData("a\u001b]8;;https://evil.example\u0007link\u001b]8;;\u0007b", "alinkb")]
    [InlineData("copy\u001b]52;c;aGk=\u0007me", "copyme")]
    [InlineData("ab\u202ecd\u200bef", "abcdef")]
    [InlineData("x\ufe0fy\U000E0041z", "xyz")]
    [InlineData("bell\u0007 and nul\u0000", "bell and nul")]
    public void Clean_RemovesEscapesAndInvisibleCharacters(string input, string expected) =>
        Assert.Equal(expected, EngineText.Clean(input));

    [Fact]
    public void Clean_KeepsNewlinesUnlessSingleLine()
    {
        Assert.Equal("a\nb\tc", EngineText.Clean("a\nb\tc"));
        Assert.Equal("a b c", EngineText.Clean("a\nb\tc", singleLine: true));
        Assert.Equal("ok", EngineText.Clean("o\u2028k"));
    }

    [Fact]
    public void Clean_KeepsOrdinaryTextAndEmoji() =>
        Assert.Equal("Approve F-030 ✓ 🚀 <Window/> {Binding}", EngineText.Clean("Approve F-030 ✓ 🚀 <Window/> {Binding}"));

    [Fact]
    public void Head_NeverSplitsASurrogatePair()
    {
        Assert.Equal("a", EngineText.Head("a🚀", 2));
        Assert.Equal("a🚀", EngineText.Head("a🚀", 3));
    }
}

public class WordsTests
{
    [Fact]
    public void Activity_UsesTheConsolesWordsAndUnknownForTheRest()
    {
        Assert.Equal("Developer is working", Words.Activity("developer_working"));
        Assert.Equal("unknown", Words.Activity("something_new"));
        Assert.Equal("unknown", Words.Activity(null));
    }

    [Fact]
    public void Stage_ShowsAnUnknownStagesId()
    {
        Assert.Equal("Building", Words.Stage("build_and_test_prep"));
        Assert.Equal("new_stage", Words.Stage("new_stage"));
    }

    [Fact]
    public void Duration_IsShort()
    {
        Assert.Equal("5s", Words.Duration(TimeSpan.FromSeconds(5)));
        Assert.Equal("3m", Words.Duration(TimeSpan.FromMinutes(3.5)));
        Assert.Equal("2h 10m", Words.Duration(TimeSpan.FromMinutes(130)));
    }
}

public class BackoffTests
{
    [Fact]
    public void Next_DoublesFromOneSecondToSixtyAndResets()
    {
        var b = new Backoff();
        var waits = Enumerable.Range(0, 9).Select(_ => (int)b.Next().TotalSeconds).ToList();
        Assert.Equal([1, 2, 4, 8, 16, 32, 60, 60, 60], waits);
        Assert.Equal(9, b.Attempt);
        b.Reset();
        Assert.Equal(1, (int)b.Next().TotalSeconds);
        Assert.Equal(1, b.Attempt);
    }
}

public class NotificationTrackerTests
{
    private static Waiting W(string id) => new("acme", "decision", id, "t");

    [Fact]
    public void Observe_FirstReadIsABaselineThenEachNewItemOnce()
    {
        var t = new NotificationTracker();
        Assert.Empty(t.Observe("acme", [W("D-0001")]));
        Assert.Equal(["D-0002"], t.Observe("acme", [W("D-0001"), W("D-0002")]).Select(w => w.Id));
        Assert.Empty(t.Observe("acme", [W("D-0001"), W("D-0002")]));
        Assert.Empty(t.Observe("acme", [W("D-0002")]));
    }

    [Fact]
    public void Forget_StartsAgainWithABaseline()
    {
        var t = new NotificationTracker();
        t.Observe("acme", []);
        t.Forget("acme");
        Assert.Empty(t.Observe("acme", [W("D-0003")]));
    }
}

public class InterviewChoicesTests
{
    private static InterviewItem Question(string? suggested, params string[] options) =>
        new("q1", 2, "question", "open", "Which?", "Because", null, null, suggested, options, [], [], []);

    [Fact]
    public void Question_OffersTheSuggestionFirstThenOptionsThenTheFixedChoices()
    {
        var c = InterviewChoices.For(Question("Blue", "Red", "Blue", "Something else"), advisor: true);
        Assert.Equal(["Blue (recommended)", "Red", "Something else", "Type my own answer", "More information", "Defer", "Ask the advisor"], c.Select(x => x.Label));
        Assert.True(c[0].Recommended);
        Assert.Equal("Blue", InterviewChoices.ReplyText(c[0], null));
    }

    [Fact]
    public void Question_AnOpenOptionNeedsTheOwnersWords()
    {
        var open = InterviewChoices.For(Question(null, "Something else"), advisor: false)[0];
        Assert.True(open.NeedsText);
        Assert.Null(InterviewChoices.ReplyText(open, "  "));
        Assert.Equal("Something else: green", InterviewChoices.ReplyText(open, "green"));
    }

    [Fact]
    public void Question_ABlankSuggestionIsNotOffered()
    {
        var c = InterviewChoices.For(Question("  ", "Red"), advisor: false);
        Assert.Equal("Red", c[0].Label);
        Assert.DoesNotContain(c, x => x.Label == "Ask the advisor");
    }

    [Fact]
    public void Assumption_IsApproveOrReject()
    {
        var item = Question(null) with { Kind = "assumption" };
        Assert.Equal(["approve_assumption", "reject_assumption"], InterviewChoices.For(item, false).Select(x => x.Kind));
    }

    [Fact]
    public void UnknownKind_HasNoChoices() =>
        Assert.Empty(InterviewChoices.For(Question(null) with { Kind = "new_kind" }, false));

    [Fact]
    public void MoreInformation_SendsWhatWasTypedOrNothingSpecific()
    {
        var more = InterviewChoices.For(Question(null), false).Single(x => x.Kind == "more_info");
        Assert.Equal("Nothing specific", InterviewChoices.ReplyText(more, ""));
        Assert.Equal("the costs", InterviewChoices.ReplyText(more, "the costs"));
    }
}

public class EngineIndexTests
{
    private static EngineIndex Parse(string json) => EngineIndex.Parse(Encoding.UTF8.GetBytes(json));

    [Fact]
    public void Parse_ReadsEveryProject()
    {
        var i = Parse("""{"schema":"engine-index/1.0","pid":12,"projects":[{"name":"acme","config_repo":"E:\\c\\acme","version":"1.16","capabilities":["transcript"],"channel":"\\\\.\\pipe\\software-factory-ab"},{"name":"beta","config_repo":"b","version":"1.16","capabilities":[],"channel":"c","held":true}]}""");
        Assert.Equal(12, i.Pid);
        Assert.Equal(["acme", "beta"], i.Projects.Select(p => p.Name));
        Assert.Contains("transcript", i.Projects[0].Capabilities);
        Assert.True(i.Projects[1].Held);
    }

    [Theory]
    [InlineData("""{"schema":"engine-index/2.0","pid":1,"projects":[]}""")]
    [InlineData("""{"schema":"engine-index/1.0","pid":0,"projects":[]}""")]
    [InlineData("""{"schema":"engine-index/1.0","pid":1,"projects":[{"name":"a b","config_repo":"x","version":"1.16","capabilities":[],"channel":"c"}]}""")]
    [InlineData("""{"schema":"engine-index/1.0","pid":1,"projects":[{"name":"a","config_repo":"x","version":"1.16","capabilities":[],"channel":"c"},{"name":"a","config_repo":"y","version":"1.16","capabilities":[],"channel":"d"}]}""")]
    [InlineData("not json")]
    public void Parse_RefusesAnythingOffTheSchema(string json) =>
        Assert.Throws<BadResponseException>(() => Parse(json));

    // What engine/src/constants.ts CAPABILITIES lists today.
    private static readonly string[] EngineCapabilities = ["document", "inbox", "transcript", "issue", "cancel", "held", "review_link", "delegation", "model_evaluation", "calibration", "project_evaluation", "model_use", "owner_codes"];

    private static HashSet<string> Caps(params string[] c) => c.ToHashSet();

    [Fact]
    public void Incompatibility_AcceptsTheEngineAtChannel12WithItsFullCapabilityList() =>
        Assert.Null(EngineIndex.Incompatibility("1.2", Caps(EngineCapabilities)));

    [Fact]
    public void Incompatibility_OptionalCapabilitiesStayOptional() =>
        Assert.Null(EngineIndex.Incompatibility("1.2", Caps("inbox")));

    [Fact]
    public void Incompatibility_NamesTheMissingCapabilityAndTheEngineVersion()
    {
        var why = EngineIndex.Incompatibility("1.2", Caps(EngineCapabilities.Where(c => c != "inbox").ToArray()));
        Assert.Equal("The engine serves channel v1.2 but lacks inbox. Update the engine.", why);
    }

    [Theory]
    [InlineData("1.1")]
    [InlineData("x")]
    public void Incompatibility_RefusesAVersionBelowTheFloorEvenWithEveryCapability(string v) =>
        Assert.Contains($"channel v{v}", EngineIndex.Incompatibility(v, Caps(EngineCapabilities)));
}

public class AnswerWordsTests
{
    [Fact]
    public void For_NamesWhereAnItemWasAlreadyAnswered()
    {
        Assert.Equal("Already answered on GitHub: Nothing more was recorded.", AnswerWords.For(new AnswerResult.Already("github", "Approve")));
        Assert.Equal("Already answered in the console. Nothing more was recorded.", AnswerWords.For(new AnswerResult.Already("console", null)));
        Assert.StartsWith("Withdrawn by the engine", AnswerWords.For(new AnswerResult.Already("engine", null)), StringComparison.Ordinal);
    }
}
