using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace TokenServer;

/// <summary>What POST /token answers, without the HTTP part, so the tests can call it.</summary>
public static class Issue
{
    public static (int Status, Dictionary<string, string> Body) Handle(string body, string? secret, string? passcode)
    {
        if (passcode is null || passcode.Length < 12)
            return (500, Error("Set ROOM_PASSCODE to at least 12 characters"));
        try
        {
            PurpleumeToken.KeyIdFromSecret(secret);
        }
        catch (ArgumentException)
        {
            return (500, Error("Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)"));
        }
        string? room = null, given = null;
        try
        {
            using var doc = JsonDocument.Parse(body);
            if (doc.RootElement.ValueKind == JsonValueKind.Object)
            {
                if (doc.RootElement.TryGetProperty("room", out var r) && r.ValueKind == JsonValueKind.String) room = r.GetString();
                if (doc.RootElement.TryGetProperty("passcode", out var p) && p.ValueKind == JsonValueKind.String) given = p.GetString();
            }
        }
        catch (JsonException)
        {
        }
        if (room is null || given is null)
            return (400, Error("Send JSON with room and passcode"));
        // Who: whoever knows the passcode. Replace this with your own sign-in.
        // Hashing first makes both sides the same length.
        if (!CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(given)), SHA256.HashData(Encoding.UTF8.GetBytes(passcode))))
            return (401, Error("Wrong passcode"));
        // Which room: any valid name. Decide this from your own data in your application.
        if (!PurpleumeToken.ValidRoom(room))
            return (400, Error("room must be 1-128 characters of A-Z a-z 0-9 _ . : -"));
        // The server picks the identity, so nobody can join as someone else.
        var identity = "guest-" + Convert.ToHexString(RandomNumberGenerator.GetBytes(4)).ToLowerInvariant();
        var token = PurpleumeToken.MintToken(secret!, room, identity, ttl: 600);
        return (200, new() { ["token"] = token, ["identity"] = identity, ["room"] = room });
    }

    private static Dictionary<string, string> Error(string message) => new() { ["error"] = message };
}
