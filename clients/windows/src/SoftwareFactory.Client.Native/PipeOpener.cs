using System.ComponentModel;
using System.IO.Pipes;
using System.Security.Principal;
using System.Text.RegularExpressions;
using SoftwareFactory.Client.Core.Channel;

namespace SoftwareFactory.Client.Native;

/// <summary>
/// Opens a project's channel pipe with every client check of Engine control channel v1.1
/// Access (F-030 SR-2): only a local <c>\\.\pipe\</c> path; opened for identification only,
/// so the server can't act as the owner; the listening process must be the index's pid and
/// run as the owner.
/// </summary>
public sealed partial class PipeOpener : IChannelOpener
{
    private static readonly TimeSpan ConnectTimeout = TimeSpan.FromSeconds(3);

    /// <inheritdoc />
    public async Task<Stream> OpenAsync(string channel, int expectedPid, CancellationToken cancel)
    {
        var name = PipeName(channel) ?? throw new ChannelCheckException("The channel isn't a local pipe, so the app won't open it.");
        var pipe = new NamedPipeClientStream(".", name, PipeDirection.InOut, PipeOptions.Asynchronous, TokenImpersonationLevel.Identification);
        try
        {
            using var timer = CancellationTokenSource.CreateLinkedTokenSource(cancel);
            timer.CancelAfter(ConnectTimeout);
            try
            {
                await pipe.ConnectAsync(timer.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (!cancel.IsCancellationRequested)
            {
                throw new EngineAwayException("The engine's channel didn't accept the connection.");
            }
            catch (IOException e)
            {
                throw new EngineAwayException("The engine's channel isn't there.", e);
            }
            CheckServer(pipe, expectedPid);
            return pipe;
        }
        catch
        {
            await pipe.DisposeAsync().ConfigureAwait(false);
            throw;
        }
    }

    /// <summary>The pipe's name inside <c>\\.\pipe\</c>, or null for anything that isn't a plain local pipe path.</summary>
    public static string? PipeName(string channel)
    {
        ArgumentNullException.ThrowIfNull(channel);
        var m = LocalPipe().Match(channel);
        return m.Success ? m.Groups[1].Value : null;
    }

    private static void CheckServer(NamedPipeClientStream pipe, int expectedPid)
    {
        if (!NativeMethods.GetNamedPipeServerProcessId(pipe.SafePipeHandle, out var pid))
            throw new ChannelCheckException("Windows couldn't say which process serves the channel.");
        if (pid != (uint)expectedPid)
            throw new ChannelCheckException("The channel is served by a process other than the engine the index names.");
        var owner = ProcessUser(pid);
        var me = WindowsIdentity.GetCurrent().User;
        if (owner is null || me is null || owner != me)
            throw new ChannelCheckException("The channel is served by a process that doesn't run as you.");
    }

    private static SecurityIdentifier? ProcessUser(uint pid)
    {
        using var process = NativeMethods.OpenProcess(NativeMethods.ProcessQueryLimitedInformation, false, pid);
        if (process.IsInvalid) throw new ChannelCheckException($"The engine's process can't be checked ({new Win32Exception().Message}).");
        if (!NativeMethods.OpenProcessToken(process, NativeMethods.TokenQuery, out var token))
            throw new ChannelCheckException($"The engine's process can't be checked ({new Win32Exception().Message}).");
        using (token)
        {
            using var identity = new WindowsIdentity(token.DangerousGetHandle());
            return identity.User;
        }
    }

    // The engine names its pipe software-factory-<32 hex>; any plain name is accepted, but never another machine or a path.
    [GeneratedRegex(@"^\\\\\.\\pipe\\([A-Za-z0-9._-]{1,200})$")]
    private static partial Regex LocalPipe();
}
