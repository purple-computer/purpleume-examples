// Who may enter which room, what each role may do there, and the token that
// says so. Program.cs only does sign-in and HTTP.
using System.Security.Claims;
using System.Security.Cryptography;

namespace TokenEndpoint;

/// <summary>Settings from the environment (or dotnet user-secrets while developing).</summary>
public sealed class PurpleumeOptions
{
    /// <summary>PURPLEUME_API_SECRET (pum_sk_...). Stays on the server.</summary>
    public string ApiSecret { get; set; } = "";
    /// <summary>HOST_PASSCODE: signs in as a host. Stand-in for your sign-in.</summary>
    public string HostPasscode { get; set; } = "";
    /// <summary>VIEWER_PASSCODE: signs in as a viewer. Empty turns viewers off.</summary>
    public string ViewerPasscode { get; set; } = "";
    /// <summary>ROOMS: the rooms of this app.</summary>
    public IReadOnlyList<string> Rooms { get; set; } = ["lobby"];

    public bool Ready => ApiSecret.Length > 0 && HostPasscode.Length >= 12;
}

public static class RoomTokens
{
    // purpleume:excerpt start
    /// <summary>Seconds a token can be used to join. People already in the call stay connected after that.</summary>
    public const int Ttl = 600;

    /// <summary>
    /// What each role may do. Written out in full: anything left out of grants
    /// is allowed. The page has no chat, so nobody gets the message grant.
    /// </summary>
    public static readonly IReadOnlyDictionary<string, Grants> RoleGrants = new Dictionary<string, Grants>
    {
        ["host"] = new(Publish: true, Subscribe: true, Sources: ["camera", "microphone", "screen"], Message: false),
        ["viewer"] = new(Publish: false, Subscribe: true, Sources: [], Message: false),
    };

    /// <summary>Which room: only the rooms of this app. Look up the user's membership in your database here.</summary>
    public static bool MayEnter(ClaimsPrincipal user, string room, PurpleumeOptions options) =>
        user.FindFirstValue(ClaimTypes.Role) is { } role && RoleGrants.ContainsKey(role) && options.Rooms.Contains(room);

    /// <summary>A token for the signed-in user. Identity, name and grants come from the auth cookie, never from the request.</summary>
    public static string MintFor(ClaimsPrincipal user, string room, string apiSecret, long? now = null)
    {
        var iat = now ?? DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        return PurpleumeToken.SignClaims(apiSecret, new Claims
        {
            Sub = user.FindFirstValue(ClaimTypes.NameIdentifier)!,
            Name = user.FindFirstValue(ClaimTypes.Name),
            Jti = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant(),
            Iat = iat,
            Nbf = iat,
            Exp = iat + Ttl,
            Room = room,
            Region = "global",
            Grants = RoleGrants[user.FindFirstValue(ClaimTypes.Role)!],
        });
    }
    // purpleume:excerpt end
}
