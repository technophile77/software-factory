using System.Text.Json;
using System.Text.RegularExpressions;
using SoftwareFactory.Client.Core.Text;

namespace SoftwareFactory.Client.Core.Channel;

/// <summary>Strict readers for engine answers: anything off the contract is a <see cref="BadResponseException"/> (fail closed, S5.1).</summary>
internal static partial class Read
{
    [GeneratedRegex("^[A-Za-z0-9_-]{1,64}$")]
    public static partial Regex IdPattern();

    public static JsonElement Obj(JsonElement e, string what)
    {
        if (e.ValueKind != JsonValueKind.Object) throw new BadResponseException($"The engine sent an invalid {what}.");
        return e;
    }

    public static bool Has(JsonElement o, string name) =>
        o.TryGetProperty(name, out var v) && v.ValueKind is not (JsonValueKind.Null or JsonValueKind.Undefined);

    public static JsonElement Field(JsonElement o, string name)
    {
        if (!o.TryGetProperty(name, out var v)) throw new BadResponseException($"The engine's answer has no {name}.");
        return v;
    }

    /// <summary>Engine text, cleaned (SR-1).</summary>
    public static string Text(JsonElement o, string name, bool singleLine = false)
    {
        var v = Field(o, name);
        if (v.ValueKind != JsonValueKind.String) throw new BadResponseException($"The engine sent an invalid {name}.");
        return EngineText.Clean(v.GetString(), singleLine);
    }

    public static string? OptText(JsonElement o, string name, bool singleLine = false) =>
        Has(o, name) ? Text(o, name, singleLine) : null;

    /// <summary>A checked id: only these reach buttons, headers and notifications (SR-1).</summary>
    public static string Id(JsonElement o, string name, Regex? pattern = null)
    {
        var v = Field(o, name);
        var s = v.ValueKind == JsonValueKind.String ? v.GetString()! : null;
        if (s is null || !(pattern ?? IdPattern()).IsMatch(s)) throw new BadResponseException($"The engine sent an invalid {name}.");
        return s;
    }

    public static string? OptId(JsonElement o, string name, Regex? pattern = null) => Has(o, name) ? Id(o, name, pattern) : null;

    public static long Int(JsonElement o, string name, long min = 0)
    {
        var v = Field(o, name);
        if (v.ValueKind != JsonValueKind.Number || !v.TryGetInt64(out var n) || n < min) throw new BadResponseException($"The engine sent an invalid {name}.");
        return n;
    }

    public static double? OptNumber(JsonElement o, string name)
    {
        if (!Has(o, name)) return null;
        var v = o.GetProperty(name);
        if (v.ValueKind != JsonValueKind.Number) throw new BadResponseException($"The engine sent an invalid {name}.");
        return v.GetDouble();
    }

    public static bool Bool(JsonElement o, string name, bool fallback = false)
    {
        if (!Has(o, name)) return fallback;
        var v = o.GetProperty(name);
        return v.ValueKind switch
        {
            JsonValueKind.True => true,
            JsonValueKind.False => false,
            _ => throw new BadResponseException($"The engine sent an invalid {name}."),
        };
    }

    public static IEnumerable<JsonElement> Array(JsonElement o, string name, bool optional = false)
    {
        if (optional && !Has(o, name)) return [];
        var v = Field(o, name);
        if (v.ValueKind != JsonValueKind.Array) throw new BadResponseException($"The engine sent an invalid {name}.");
        return v.EnumerateArray();
    }

    public static DateTimeOffset? Time(JsonElement o, string name)
    {
        if (!Has(o, name)) return null;
        var v = o.GetProperty(name);
        if (v.ValueKind != JsonValueKind.String
            || !DateTimeOffset.TryParse(v.GetString(), System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal, out var t))
        {
            throw new BadResponseException($"The engine sent an invalid {name}.");
        }
        return t;
    }
}
