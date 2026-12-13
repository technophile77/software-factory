namespace SoftwareFactory.Client.Core.State;

/// <summary>The reconnect waits of F-021 FR-16: 1 s, doubling to 60 s, without limit.</summary>
public sealed class Backoff
{
    private static readonly TimeSpan First = TimeSpan.FromSeconds(1);
    private static readonly TimeSpan Max = TimeSpan.FromSeconds(60);
    private TimeSpan _next = First;

    /// <summary>How many waits have been taken since the last success.</summary>
    public int Attempt { get; private set; }

    /// <summary>The next wait; each call doubles the one after.</summary>
    public TimeSpan Next()
    {
        Attempt++;
        var wait = _next;
        _next = TimeSpan.FromTicks(Math.Min(Max.Ticks, _next.Ticks * 2));
        return wait;
    }

    /// <summary>Starts again from 1 s after the engine answered.</summary>
    public void Reset()
    {
        _next = First;
        Attempt = 0;
    }
}
