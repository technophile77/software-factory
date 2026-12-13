namespace SoftwareFactory.Client.Core.Text;

/// <summary>
/// The app's own words for the engine's codes (F-018 FR-14, F-021 FR-12, F-024 FR-4),
/// copied from engine/src/terminal/interview.ts so the app and the console say the same.
/// Engine text is never shown as status.
/// </summary>
public static class Words
{
    private static readonly Dictionary<string, string> ActivityWords = new(StringComparer.Ordinal)
    {
        ["analyst_reviewing"] = "Analyst is reviewing your answers",
        ["analyst_researching"] = "Analyst is researching",
        ["analyst_writing_spec"] = "Analyst is writing the specification",
        ["security_reviewing"] = "Security reviewer is reviewing the specification",
        ["readiness_check"] = "Checking readiness",
        ["advisor_working"] = "Advisor is working",
        ["waiting_for_owner"] = "Waiting for your answer",
        ["waiting_for_decision"] = "Waiting for your decision",
        ["paused"] = "The feature is paused",
        ["idle"] = "The factory is idle",
        ["waiting_on_dependency"] = "Waiting for a feature it depends on",
        ["developer_working"] = "Developer is working",
        ["test_engineer_working"] = "Test engineer is working",
        ["merging"] = "Merging the branches",
        ["resolving_conflicts"] = "Resolving merge conflicts",
        ["tests_running"] = "Tests are running",
        ["classifying_failures"] = "Looking into failing tests",
        ["code_reviewing"] = "Code Review is running",
        ["validating"] = "Validation judge is checking the feature",
        ["opening_pr"] = "Opening the pull request",
        ["waiting_for_ci"] = "Pull request open, waiting for CI",
        ["pr_ready"] = "Pull request ready for your review",
        ["build_stopped"] = "The build is stopped",
        ["closed"] = "Closed (pull request merged)",
        ["cancelled"] = "Cancelled",
    };

    private static readonly Dictionary<string, string> StageWords = new(StringComparer.Ordinal)
    {
        ["request"] = "Request",
        ["requirements_interview"] = "Interview",
        ["security_testability_review"] = "Security review",
        ["security_gate_1"] = "Security review",
        ["readiness_gate"] = "Readiness",
        ["build_and_test_prep"] = "Building",
        ["orchestrator_review"] = "Testing",
        ["code_review"] = "Code review",
        ["validation"] = "Validation",
        ["pull_request"] = "Pull request",
        ["blocked"] = "Blocked",
        ["run_review"] = "Run review",
    };

    /// <summary>The words for an activity code; unknown or missing codes read "unknown", as the contract asks.</summary>
    public static string Activity(string? code) =>
        code is not null && ActivityWords.TryGetValue(code, out var w) ? w : "unknown";

    /// <summary>The words for a stage; an unknown stage shows its checked id.</summary>
    public static string Stage(string? stage) =>
        stage is null ? string.Empty : StageWords.TryGetValue(stage, out var w) ? w : stage;

    /// <summary>"5s", "3m", "2h 10m": how long something has run.</summary>
    public static string Duration(TimeSpan t)
    {
        if (t < TimeSpan.Zero) t = TimeSpan.Zero;
        if (t.TotalMinutes < 1) return $"{(int)t.TotalSeconds}s";
        if (t.TotalHours < 1) return $"{(int)t.TotalMinutes}m";
        return t.Minutes == 0 ? $"{(int)t.TotalHours}h" : $"{(int)t.TotalHours}h {t.Minutes}m";
    }
}
