using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using SoftwareFactory.Client.Core.Channel;

namespace SoftwareFactory.Client.Core.Tests;

/// <summary>An error a fake handler throws to answer with a JSON-RPC error.</summary>
public sealed class FakeError(int code, string message, object? data = null) : Exception(message)
{
    public int Code { get; } = code;
    public object? Data2 { get; } = data;
}

/// <summary>
/// A stand-in for one project's channel: line-delimited JSON-RPC over a loopback socket,
/// answering from a handler. Records every call so tests can check what the app sent.
/// </summary>
public sealed class FakeEngine : IAsyncDisposable
{
    private readonly TcpListener _listener = new(IPAddress.Loopback, 0);
    private readonly CancellationTokenSource _stop = new();
    private readonly List<TcpClient> _clients = [];
    private readonly Task _accept;

    public FakeEngine(Func<string, JsonElement, object?> handler)
    {
        Handler = handler;
        _listener.Start();
        _accept = Task.Run(AcceptAsync);
    }

    public Func<string, JsonElement, object?> Handler { get; set; }

    public int Port => ((IPEndPoint)_listener.LocalEndpoint).Port;

    public ConcurrentQueue<(string Method, JsonElement Params)> Calls { get; } = new();

    public int Count(string method) => Calls.Count(c => c.Method == method);

    /// <summary>Drops every open connection, as an engine restart does.</summary>
    public void DropConnections()
    {
        lock (_clients)
        {
            foreach (var c in _clients) c.Dispose();
            _clients.Clear();
        }
    }

    private async Task AcceptAsync()
    {
        while (!_stop.IsCancellationRequested)
        {
            TcpClient client;
            try { client = await _listener.AcceptTcpClientAsync(_stop.Token); }
            catch { return; }
            lock (_clients) _clients.Add(client);
            _ = Task.Run(() => ServeAsync(client));
        }
    }

    private async Task ServeAsync(TcpClient client)
    {
        try
        {
            var stream = client.GetStream();
            using var reader = new StreamReader(stream, new UTF8Encoding(false));
            while (await reader.ReadLineAsync(_stop.Token) is { } line)
            {
                var req = JsonNode.Parse(line)!.AsObject();
                var method = req["method"]!.GetValue<string>();
                var p = req["params"] is { } pn ? JsonSerializer.SerializeToElement(pn) : JsonSerializer.SerializeToElement(new { });
                Calls.Enqueue((method, p));
                JsonObject resp = new() { ["jsonrpc"] = "2.0", ["id"] = req["id"]!.DeepClone() };
                try
                {
                    var result = Handler(method, p);
                    resp["result"] = JsonSerializer.SerializeToNode(result) ?? new JsonObject();
                }
                catch (FakeError e)
                {
                    var err = new JsonObject { ["code"] = e.Code, ["message"] = e.Message };
                    if (e.Data2 is not null) err["data"] = JsonSerializer.SerializeToNode(e.Data2);
                    resp["error"] = err;
                }
                var bytes = Encoding.UTF8.GetBytes(resp.ToJsonString() + "\n");
                await stream.WriteAsync(bytes, _stop.Token);
            }
        }
        catch
        {
            // A dropped connection ends this client.
        }
    }

    public async ValueTask DisposeAsync()
    {
        await _stop.CancelAsync();
        _listener.Stop();
        DropConnections();
        try { await _accept; } catch { }
        _stop.Dispose();
    }
}

/// <summary>Opens channels named "tcp:&lt;port&gt;" with no checks: the checks are Native's and tested on Windows.</summary>
public sealed class TcpOpener : IChannelOpener
{
    public async Task<Stream> OpenAsync(string channel, int expectedPid, CancellationToken cancel)
    {
        var port = int.Parse(channel["tcp:".Length..], System.Globalization.CultureInfo.InvariantCulture);
        var c = new TcpClient();
        try
        {
            await c.ConnectAsync(IPAddress.Loopback, port, cancel);
        }
        catch (SocketException e)
        {
            c.Dispose();
            throw new EngineAwayException("nothing listens", e);
        }
        return c.GetStream();
    }
}

/// <summary>An index the test changes as it goes.</summary>
public sealed class FakeIndex : IEngineIndexSource
{
    public string Location => "test";
    public EngineIndex? Current { get; set; }
    public EngineIndex? Read() => Current;

    public static EngineIndex Of(params (string Name, FakeEngine Engine)[] projects) =>
        new(4242, projects.Select(p => new IndexedProject(p.Name, $"/repos/{p.Name}", "1.16", new HashSet<string> { "transcript" }, $"tcp:{p.Engine.Port}", false)).ToList());
}
