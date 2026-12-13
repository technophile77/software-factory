using System.Security.AccessControl;
using System.Security.Principal;
using SoftwareFactory.Client.Core.Channel;
using SoftwareFactory.Client.Native;

namespace SoftwareFactory.Client.Windows.Tests;

public class PipeOpenerTests
{
    [Theory]
    [InlineData(@"\\.\pipe\software-factory-0123456789abcdef0123456789abcdef", "software-factory-0123456789abcdef0123456789abcdef")]
    [InlineData(@"\\server\pipe\software-factory-1", null)]
    [InlineData(@"\\.\pipe\..\x", null)]
    [InlineData(@"\\.\pipe\a\b", null)]
    [InlineData(@"C:\temp\engine.sock", null)]
    [InlineData(@"\\?\pipe\x", null)]
    public void PipeName_AcceptsOnlyALocalPipe(string channel, string? expected) =>
        Assert.Equal(expected, PipeOpener.PipeName(channel));

    [Fact]
    public async Task Open_ARemotePathIsRefusedBeforeAnyConnection() =>
        await Assert.ThrowsAsync<ChannelCheckException>(() => new PipeOpener().OpenAsync(@"\\server\pipe\x", 1, default));

    [Fact]
    public async Task Open_NoPipeIsTheEngineAway() =>
        await Assert.ThrowsAsync<EngineAwayException>(() => new PipeOpener().OpenAsync($@"\\.\pipe\sf-test-{Guid.NewGuid():N}", 1, default));

    [Fact]
    public async Task Open_APipeServedByAnotherPidIsRefused()
    {
        var name = $"sf-test-{Guid.NewGuid():N}";
        await using var server = new System.IO.Pipes.NamedPipeServerStream(name, System.IO.Pipes.PipeDirection.InOut, 1, System.IO.Pipes.PipeTransmissionMode.Byte, System.IO.Pipes.PipeOptions.Asynchronous);
        var wait = server.WaitForConnectionAsync();
        var e = await Assert.ThrowsAsync<ChannelCheckException>(() => new PipeOpener().OpenAsync($@"\\.\pipe\{name}", Environment.ProcessId + 1, default));
        Assert.Contains("other than the engine", e.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Open_APipeServedByThisUsersProcessWithTheRightPidConnects()
    {
        var name = $"sf-test-{Guid.NewGuid():N}";
        await using var server = new System.IO.Pipes.NamedPipeServerStream(name, System.IO.Pipes.PipeDirection.InOut, 1, System.IO.Pipes.PipeTransmissionMode.Byte, System.IO.Pipes.PipeOptions.Asynchronous);
        var wait = server.WaitForConnectionAsync();
        await using var stream = await new PipeOpener().OpenAsync($@"\\.\pipe\{name}", Environment.ProcessId, default);
        await wait;
        Assert.True(server.IsConnected);
    }
}

public sealed class IndexFileTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), $"sf-index-{Guid.NewGuid():N}");

    public IndexFileTests() => Directory.CreateDirectory(_dir);

    public void Dispose() => Directory.Delete(_dir, recursive: true);

    private string Write(string json)
    {
        var path = Path.Combine(_dir, "engine.json");
        File.WriteAllText(path, json);
        return path;
    }

    [Fact]
    public void Read_NoFileIsNoEngine() =>
        Assert.Null(new IndexFile(Path.Combine(_dir, "missing.json")).Read());

    [Fact]
    public void Read_TheOwnersFileIsRead()
    {
        var path = Write("""{"schema":"engine-index/1.0","pid":5,"projects":[]}""");
        Assert.Equal(5, new IndexFile(path).Read()!.Pid);
    }

    [Fact]
    public void Read_AFileOthersCanWriteIsRefused()
    {
        var path = Write("""{"schema":"engine-index/1.0","pid":5,"projects":[]}""");
        var info = new FileInfo(path);
        var acl = info.GetAccessControl();
        acl.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid, null), FileSystemRights.Write, AccessControlType.Allow));
        info.SetAccessControl(acl);
        var e = Assert.Throws<ChannelCheckException>(() => new IndexFile(path).Read());
        Assert.Contains("Someone other than you", e.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void DefaultPath_IsTheEnginesDefaultHome() =>
        Assert.EndsWith(Path.Combine("software-factory", "engine", "run", "engine.json"), IndexFile.DefaultPath(), StringComparison.OrdinalIgnoreCase);
}
