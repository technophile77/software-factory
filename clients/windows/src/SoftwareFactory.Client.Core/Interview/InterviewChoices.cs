using System.Text.RegularExpressions;
using SoftwareFactory.Client.Core.Channel;

namespace SoftwareFactory.Client.Core.Interview;

/// <summary>A choice on an interview item: the reply kind it sends, and whether it needs the owner's words.</summary>
public sealed record InterviewChoice(string Label, string Kind, string? FixedText, bool NeedsText, bool Recommended = false, string? TextPrefix = null);

/// <summary>
/// The choices each interview item offers, as the terminal interview offers them
/// (engine/src/terminal/interview.ts): never built from item text other than the
/// suggested answer and options themselves.
/// </summary>
public static partial class InterviewChoices
{
    /// <summary>The choices for <paramref name="item"/>; empty for a kind the app doesn't know.</summary>
    public static IReadOnlyList<InterviewChoice> For(InterviewItem item, bool advisor)
    {
        ArgumentNullException.ThrowIfNull(item);
        switch (item.Kind)
        {
            case "question":
                var list = new List<InterviewChoice>();
                foreach (var (text, recommended) in Answers(item))
                {
                    var open = OpenOption().IsMatch(text.Trim());
                    list.Add(new InterviewChoice(recommended ? $"{text} (recommended)" : text, "answer", open ? null : text, open, recommended, open ? $"{text.Trim()}: " : null));
                }
                list.Add(new InterviewChoice("Type my own answer", "answer", null, true));
                list.Add(new InterviewChoice("More information", "more_info", "Nothing specific", false));
                list.Add(new InterviewChoice("Defer", "defer", "Defer", false));
                if (advisor) list.Add(new InterviewChoice("Ask the advisor", "ask_advisor", "Ask the advisor", false));
                return list;
            case "assumption":
                return [new("Approve", "approve_assumption", "Approve", false), new("Reject", "reject_assumption", "Reject", false)];
            case "advisor_proposal":
                return [new("Approve the advisor call", "approve_advisor", "Approve the advisor call", false), new("Decline", "decline_advisor", "Decline", false)];
            case "source_confirmation":
                return [new("Confirm the list", "confirm_sources", "Confirm the list", false), new("Reopen some lines", "reopen_sources", null, true)];
            default:
                return [];
        }
    }

    /// <summary>The suggested answer first (only a real one), then the other options.</summary>
    public static IEnumerable<(string Text, bool Recommended)> Answers(InterviewItem item)
    {
        ArgumentNullException.ThrowIfNull(item);
        if (!string.IsNullOrWhiteSpace(item.Suggested)) yield return (item.Suggested, true);
        foreach (var o in item.Options)
            if (o != item.Suggested) yield return (o, false);
    }

    /// <summary>The reply text for a choice and what the owner typed; null when nothing would be sent.</summary>
    public static string? ReplyText(InterviewChoice choice, string? typed)
    {
        ArgumentNullException.ThrowIfNull(choice);
        if (!choice.NeedsText)
        {
            // "More information" may carry what to look into.
            return choice.Kind == "more_info" && !string.IsNullOrWhiteSpace(typed) ? typed : choice.FixedText;
        }
        if (string.IsNullOrWhiteSpace(typed)) return null;
        return choice.TextPrefix is null ? typed : choice.TextPrefix + typed;
    }

    // An option like "Something else" means nothing without the owner's own words.
    [GeneratedRegex(@"^(?:something else|other|another|none of (?:these|the above)|i'?ll describe)\b|(?::|…|\.\.\.)$", RegexOptions.IgnoreCase)]
    private static partial Regex OpenOption();
}
