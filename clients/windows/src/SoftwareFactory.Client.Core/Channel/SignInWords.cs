namespace SoftwareFactory.Client.Core.Channel;

/// <summary>
/// F-031 FR-12: sends a sign-in code and says, in the app's own words, why it didn't sign in
/// (SR-1: prompts come from the app, never from engine text).
/// </summary>
public static class SignInWords
{
    /// <summary>The prompt beside the code box; it also says where codes are asked (SR-10).</summary>
    public const string Prompt = "Enter the 6-digit code from your authenticator app (Authy), or sign in with GitHub instead. The factory asks for this code only in the console and this app.";

    /// <summary>Runs <paramref name="submit"/>; null once signed in, otherwise why not.</summary>
    public static async Task<string?> SubmitAsync(Func<Task> submit)
    {
        try
        {
            await submit().ConfigureAwait(false);
            return null;
        }
        catch (RpcException e) when (e.Code == ChannelErrors.CodeInvalid)
        {
            return "That code didn't work. Try the next one the app shows." + Clock(e);
        }
        catch (RpcException e) when (e.Code == ChannelErrors.CodeLocked)
        {
            return "Too many wrong codes, so codes are refused for a while. Wait, or sign in with GitHub." + Clock(e);
        }
        catch (RpcException e) when (e.Code == ChannelErrors.CodesOff)
        {
            return "Authenticator codes are off. Sign in with GitHub.";
        }
    }

    private static string Clock(RpcException e) =>
        e.ClockOffS is int off ? $" Your PC's clock is {Math.Abs(off)} s off; codes depend on it." : "";
}
