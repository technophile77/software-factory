namespace SoftwareFactory.Client.Core.Channel;

/// <summary>The app's own words for answer results, the console's words (engine/src/mcp/operations.ts).</summary>
public static class AnswerWords
{
    /// <summary>The refusals the engine may send, and what the owner reads.</summary>
    public static readonly IReadOnlyDictionary<string, string> Refusals = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["unknown_item"] = "The engine has no such item; nothing was recorded.",
        ["not_allowed"] = "That action isn't one this item takes; nothing was recorded.",
        ["no_console"] = "This engine can't record answers from the app for this project; answer on the item's GitHub issue.",
        ["confirm_failed"] = "That code didn't match, or it expired; nothing was recorded. Pick the action again for a new code.",
        ["note_too_long"] = "The note is too long; nothing was recorded.",
    };

    /// <summary>What the owner reads for a result; the confirm request's own words are shown beside it.</summary>
    public static string For(AnswerResult r) => r switch
    {
        AnswerResult.Recorded => "Recorded. The item's GitHub issue says it was answered here.",
        AnswerResult.Confirm => "To confirm, type the code shown and press Confirm.",
        AnswerResult.Already { By: "engine" } => "Withdrawn by the engine: this item no longer needs an answer. Nothing was recorded.",
        AnswerResult.Already a => $"Already answered {Where(a.By)}{(a.Action is null ? "." : ":")} Nothing more was recorded.",
        AnswerResult.Changed => "This item changed since you opened it; here is the new version. Nothing was recorded.",
        AnswerResult.Refused f => Refusals[f.Reason],
        _ => throw new ArgumentOutOfRangeException(nameof(r)),
    };

    private static string Where(string by) => by switch
    {
        "console" => "in the console",
        "link" => "on the review link",
        _ => "on GitHub",
    };
}
