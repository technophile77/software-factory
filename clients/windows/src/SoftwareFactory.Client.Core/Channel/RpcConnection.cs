using System.Buffers;
using System.Collections.Concurrent;
using System.Text;
using System.Text.Json;

namespace SoftwareFactory.Client.Core.Channel;

/// <summary>An error the engine returned for a call (Engine control channel error codes).</summary>
public sealed class RpcException(int code, string message, string? startedAt = null, int? clockOffS = null) : Exception(message)
{
    /// <summary>The JSON-RPC error code, for example -32004 for an unknown or expired session.</summary>
    public int Code { get; } = code;

    /// <summary><c>data.started_at</c> of a <c>busy</c> error, checked as an ISO 8601 time; otherwise null.</summary>
    public string? StartedAt { get; } = startedAt;

    /// <summary>F-031 FR-13: <c>data.clock_off_s</c> of a refused code, when the PC's clock is far enough off to matter.</summary>
    public int? ClockOffS { get; } = clockOffS;
}

/// <summary>The engine can't be reached: the connection dropped, timed out or never opened.</summary>
public sealed class EngineAwayException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>The engine sent something the contract doesn't allow; the app fails closed.</summary>
public sealed class BadResponseException(string message) : Exception(message);

/// <summary>
/// JSON-RPC 2.0 over one stream: one message per line, UTF-8, at most 1 MiB (Engine
/// control channel v1.1 framing). Calls may overlap; notifications from the engine are
/// ignored, because the app reads everything it shows by polling, as the console does.
/// </summary>
public sealed class RpcConnection : IAsyncDisposable
{
    /// <summary>The channel's frame limit.</summary>
    public const int MaxFrame = 1024 * 1024;

    private readonly Stream _stream;
    private readonly SemaphoreSlim _writeLock = new(1, 1);
    private readonly ConcurrentDictionary<long, TaskCompletionSource<JsonElement>> _pending = new();
    private readonly CancellationTokenSource _closing = new();
    private readonly Task _reader;
    private long _nextId;
    private volatile Exception? _closedBecause;

    /// <summary>Starts reading <paramref name="stream"/>; the connection owns it.</summary>
    public RpcConnection(Stream stream)
    {
        _stream = stream ?? throw new ArgumentNullException(nameof(stream));
        _reader = Task.Run(ReadLoopAsync);
    }

    /// <summary>True once the stream has ended or failed.</summary>
    public bool IsClosed => _closedBecause is not null;

    /// <summary>
    /// Sends one call and waits for its answer. <paramref name="timeout"/> covers the whole
    /// call; a call that waits on the engine (<c>wait_s</c>) passes a longer one.
    /// </summary>
    public async Task<JsonElement> CallAsync(string method, object? parameters, TimeSpan timeout, CancellationToken cancel = default)
    {
        if (_closedBecause is { } why) throw new EngineAwayException("The connection to the engine is closed.", why);
        var id = Interlocked.Increment(ref _nextId);
        var tcs = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pending[id] = tcs;
        try
        {
            var frame = JsonSerializer.SerializeToUtf8Bytes(new Request(id, method, parameters), ChannelJson.Options);
            if (frame.Length + 1 > MaxFrame) throw new ArgumentException("The request is larger than the channel allows.", nameof(parameters));
            await _writeLock.WaitAsync(cancel).ConfigureAwait(false);
            try
            {
                await _stream.WriteAsync(frame, cancel).ConfigureAwait(false);
                await _stream.WriteAsync("\n"u8.ToArray(), cancel).ConfigureAwait(false);
                await _stream.FlushAsync(cancel).ConfigureAwait(false);
            }
            catch (IOException e)
            {
                Close(e);
                throw new EngineAwayException("The connection to the engine was lost.", e);
            }
            finally
            {
                _writeLock.Release();
            }
            using var timer = CancellationTokenSource.CreateLinkedTokenSource(cancel);
            timer.CancelAfter(timeout);
            try
            {
                return await tcs.Task.WaitAsync(timer.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (!cancel.IsCancellationRequested)
            {
                throw new EngineAwayException("The engine didn't answer in time.");
            }
        }
        finally
        {
            _pending.TryRemove(id, out _);
        }
    }

    private async Task ReadLoopAsync()
    {
        var buffer = ArrayPool<byte>.Shared.Rent(64 * 1024);
        var line = new MemoryStream();
        try
        {
            while (!_closing.IsCancellationRequested)
            {
                var n = await _stream.ReadAsync(buffer, _closing.Token).ConfigureAwait(false);
                if (n == 0) throw new EndOfStreamException("The engine closed the connection.");
                var start = 0;
                for (var i = 0; i < n; i++)
                {
                    if (buffer[i] != (byte)'\n') continue;
                    if (line.Length + (i - start) > MaxFrame) throw new BadResponseException("The engine sent a message larger than the channel allows.");
                    line.Write(buffer, start, i - start);
                    start = i + 1;
                    Dispatch(line.ToArray());
                    line.SetLength(0);
                }
                line.Write(buffer, start, n - start);
                if (line.Length > MaxFrame) throw new BadResponseException("The engine sent a message larger than the channel allows.");
            }
        }
        catch (Exception e)
        {
            Close(e);
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(buffer);
        }
    }

    private void Dispatch(byte[] frame)
    {
        using var doc = JsonDocument.Parse(frame);
        var root = doc.RootElement;
        if (root.ValueKind != JsonValueKind.Object) throw new BadResponseException("The engine sent a message that isn't a JSON object.");
        if (!root.TryGetProperty("id", out var idEl) || idEl.ValueKind != JsonValueKind.Number || !idEl.TryGetInt64(out var id)) return;
        if (!_pending.TryGetValue(id, out var tcs)) return;
        if (root.TryGetProperty("error", out var err) && err.ValueKind == JsonValueKind.Object)
        {
            var code = err.TryGetProperty("code", out var c) && c.TryGetInt32(out var ci) ? ci : 0;
            var message = err.TryGetProperty("message", out var m) && m.ValueKind == JsonValueKind.String ? m.GetString()! : "The engine refused the call.";
            string? startedAt = null;
            if (code == ChannelErrors.Busy && err.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Object
                && data.TryGetProperty("started_at", out var sa) && sa.ValueKind == JsonValueKind.String
                && DateTimeOffset.TryParse(sa.GetString(), System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal, out _))
            {
                startedAt = sa.GetString();
            }
            int? clockOffS = null;
            if ((code == ChannelErrors.CodeInvalid || code == ChannelErrors.CodeLocked) && err.TryGetProperty("data", out var cd) && cd.ValueKind == JsonValueKind.Object
                && cd.TryGetProperty("clock_off_s", out var off) && off.ValueKind == JsonValueKind.Number && off.TryGetInt32(out var offS))
            {
                clockOffS = offS;
            }
            tcs.TrySetException(new RpcException(code, Text.EngineText.Clean(message, singleLine: true), startedAt, clockOffS));
            return;
        }
        if (!root.TryGetProperty("result", out var result)) throw new BadResponseException("The engine sent an answer with neither result nor error.");
        tcs.TrySetResult(result.Clone());
    }

    private void Close(Exception why)
    {
        if (_closedBecause is not null) return;
        _closedBecause = why;
        _closing.Cancel();
        foreach (var (_, tcs) in _pending) tcs.TrySetException(new EngineAwayException("The connection to the engine was lost.", why));
        try { _stream.Dispose(); } catch (IOException) { }
    }

    /// <inheritdoc />
    public async ValueTask DisposeAsync()
    {
        Close(new ObjectDisposedException(nameof(RpcConnection)));
        try { await _reader.ConfigureAwait(false); } catch (OperationCanceledException) { }
        _closing.Dispose();
        _writeLock.Dispose();
    }

    private sealed record Request(long Id, string Method, object? Params, string Jsonrpc = "2.0");
}

/// <summary>The channel's error codes (Engine control channel, interview rules and later versions).</summary>
public static class ChannelErrors
{
    /// <summary>Another session holds the feature's lock.</summary>
    public const int Busy = -32001;
    /// <summary>The item changed since it was read.</summary>
    public const int Stale = -32002;
    /// <summary>Unknown feature or item.</summary>
    public const int Unknown = -32003;
    /// <summary>Unknown or expired session.</summary>
    public const int NoSession = -32004;
    /// <summary>The session waits for the owner's GitHub sign-in.</summary>
    public const int ApprovalPending = -32006;
    /// <summary>The sign-in failed, was denied or expired.</summary>
    public const int ApprovalFailed = -32007;
    /// <summary>The engine refused for a security reason.</summary>
    public const int Refused = -32008;
    /// <summary>The project is held for a pinned-key change.</summary>
    public const int ProjectHeld = -32010;
    /// <summary>A wrong authenticator code (channel v1.17, F-031).</summary>
    public const int CodeInvalid = -32011;
    /// <summary>Too many wrong codes; codes are refused for a while.</summary>
    public const int CodeLocked = -32012;
    /// <summary>Codes aren't set up or were stopped; sign in with GitHub.</summary>
    public const int CodesOff = -32013;
}

/// <summary>JSON options for the channel: snake_case names, no nulls sent.</summary>
public static class ChannelJson
{
    /// <summary>The serializer options every request uses.</summary>
    public static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    internal static readonly UTF8Encoding Utf8 = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);
}
