using System.Security.AccessControl;
using System.Security.Principal;
using SoftwareFactory.Client.Core.Channel;

namespace SoftwareFactory.Client.Native;

/// <summary>
/// The engine index on this PC, read only after its checks (F-023 SR-5, F-030 SR-2): a
/// plain file, not a link, at most 1 MiB, owned by the owner, and writable by nobody but
/// the owner, SYSTEM and the Administrators group.
/// </summary>
public sealed class IndexFile(string path) : IEngineIndexSource
{
    private static readonly SecurityIdentifier System = new(WellKnownSidType.LocalSystemSid, null);
    private static readonly SecurityIdentifier Administrators = new(WellKnownSidType.BuiltinAdministratorsSid, null);

    private const FileSystemRights WriteRights = FileSystemRights.WriteData | FileSystemRights.AppendData
        | FileSystemRights.WriteAttributes | FileSystemRights.WriteExtendedAttributes | FileSystemRights.Delete
        | FileSystemRights.ChangePermissions | FileSystemRights.TakeOwnership;

    /// <summary>The engine's default index: <c>%LOCALAPPDATA%\software-factory\engine\run\engine.json</c>, as the engine's default home.</summary>
    public static string DefaultPath(string? engineHome = null) =>
        Path.Combine(engineHome ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "software-factory", "engine"), "run", "engine.json");

    /// <inheritdoc />
    public string Location => path;

    /// <inheritdoc />
    public EngineIndex? Read()
    {
        var info = new FileInfo(path);
        if (!info.Exists) return null;
        if (info.LinkTarget is not null || info.Attributes.HasFlag(FileAttributes.ReparsePoint))
            throw new ChannelCheckException("The engine index is a link, so the app won't trust it.");
        CheckAccess(info);
        byte[] bytes;
        try
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            if (stream.Length > EngineIndex.MaxBytes) throw new ChannelCheckException("The engine index is larger than the app reads.");
            bytes = new byte[stream.Length];
            stream.ReadExactly(bytes);
        }
        catch (FileNotFoundException)
        {
            return null;
        }
        return EngineIndex.Parse(bytes);
    }

    /// <summary>Throws unless the file is the owner's and only the owner, SYSTEM or Administrators can change it.</summary>
    public static void CheckAccess(FileInfo info)
    {
        ArgumentNullException.ThrowIfNull(info);
        var me = WindowsIdentity.GetCurrent().User ?? throw new ChannelCheckException("Windows didn't say who you are.");
        var acl = info.GetAccessControl(AccessControlSections.Owner | AccessControlSections.Access);
        var owner = acl.GetOwner(typeof(SecurityIdentifier)) as SecurityIdentifier;
        if (owner != me && owner != Administrators && owner != System)
            throw new ChannelCheckException("The engine index isn't owned by you, so the app won't trust it.");
        foreach (FileSystemAccessRule rule in acl.GetAccessRules(true, true, typeof(SecurityIdentifier)))
        {
            if (rule.AccessControlType != AccessControlType.Allow || (rule.FileSystemRights & WriteRights) == 0) continue;
            var who = (SecurityIdentifier)rule.IdentityReference;
            if (who == me || who == System || who == Administrators) continue;
            throw new ChannelCheckException("Someone other than you can change the engine index, so the app won't trust it.");
        }
    }
}
