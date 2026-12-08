// Signs a purpleUMe connection token with System.Security.Cryptography and
// BouncyCastle (for Ed25519). Copied unchanged (apart from the namespace) from
// token-without-sdk/csharp, which checks it in every language against the same vectors.
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Org.BouncyCastle.Crypto.Parameters;
using Org.BouncyCastle.Crypto.Signers;

namespace TokenEndpoint;

/// <summary>What the participant may do. A null member is left out (allowed).</summary>
public sealed record Grants(bool? Publish = null, bool? Subscribe = null, IReadOnlyList<string>? Sources = null, bool? Message = null);

/// <summary>The members of the payload. Null or empty optional members are left out.</summary>
public sealed record Claims
{
    public string Iss { get; init; } = "";
    public string Aud { get; init; } = "rtc";
    public required string Sub { get; init; }
    public required string Jti { get; init; }
    public required long Iat { get; init; }
    public required long Nbf { get; init; }
    public required long Exp { get; init; }
    public required string Room { get; init; }
    public required string Region { get; init; }
    public string? Name { get; init; }
    public string? Metadata { get; init; }
    public Grants? Grants { get; init; }
    public bool? Moderation { get; init; }
    public string? MaxResolution { get; init; }
    public string? ModerationMode { get; init; }
}

public static partial class PurpleumeToken
{
    // pum_sk_<ULID of the key id>_<43 characters>. The key id is "key_" + that ULID.
    [GeneratedRegex("^pum_sk_([0-7][0-9A-HJKMNP-TV-Z]{25})_[A-Za-z0-9_-]{43}$")]
    private static partial Regex SecretRe();

    [GeneratedRegex("^[A-Za-z0-9_.:-]{1,128}$")]
    private static partial Regex RoomRe();

    // In .NET, $ also matches before a final newline, hence the Contains checks.
    public static bool ValidRoom(string s) => RoomRe().IsMatch(s) && !s.Contains('\n');

    private static bool ValidIdentity(string s) => IdentityRe().IsMatch(s) && !s.Contains('\n');

    [GeneratedRegex("^[A-Za-z0-9_.:@-]{1,128}$")]
    private static partial Regex IdentityRe();

    /// <summary>Step 1: the API key id, which goes in the header (kid) and in iss.</summary>
    public static string KeyIdFromSecret(string? secret)
    {
        var m = SecretRe().Match(secret ?? "");
        if (!m.Success || secret!.Contains('\n'))
            throw new ArgumentException("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)");
        return "key_" + m.Groups[1].Value;
    }

    public static byte[] KeyMaterial(string secret) =>
        HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), "rtc-token-v1"u8);

    /// <summary>Step 2: HMAC-SHA256(secret, "rtc-token-v1"), then HMAC-SHA256(that, "rtc-token-ed25519-v1") is the seed.</summary>
    public static byte[] SigningSeed(string secret) =>
        HMACSHA256.HashData(KeyMaterial(secret), "rtc-token-ed25519-v1"u8);

    /// <summary>The public key the media servers hold, base64url. Only for comparing with the test vectors.</summary>
    public static string PublicKey(string secret) =>
        B64Url(new Ed25519PrivateKeyParameters(SigningSeed(secret), 0).GeneratePublicKey().GetEncoded());

    /// <summary>
    /// Step 3: JSON written by hand, so that the bytes are the same in every language.
    /// Short escapes for " \ \b \t \n \f \r; other control characters and U+2028,
    /// U+2029 as a backslash, u and 4 lowercase hex digits; everything else as it is (UTF-8).
    /// </summary>
    public static string JsonString(string s)
    {
        var b = new StringBuilder("\"");
        foreach (var r in s.EnumerateRunes())
        {
            switch (r.Value)
            {
                case '"': b.Append("\\\""); break;
                case '\\': b.Append("\\\\"); break;
                case '\b': b.Append("\\b"); break;
                case '\t': b.Append("\\t"); break;
                case '\n': b.Append("\\n"); break;
                case '\f': b.Append("\\f"); break;
                case '\r': b.Append("\\r"); break;
                case < 0x20 or 0x2028 or 0x2029: b.Append("\\u").Append(r.Value.ToString("x4")); break;
                default: b.Append(r.ToString()); break;
            }
        }
        return b.Append('"').ToString();
    }

    private static string Bool(bool v) => v ? "true" : "false";

    /// <summary>
    /// Members in this order, optional ones only when set:
    /// iss aud sub jti iat nbf exp room region name metadata
    /// grants{publish subscribe sources message} moderation maxResolution moderationMode
    /// </summary>
    public static string PayloadJson(Claims c)
    {
        var parts = new List<string>
        {
            "\"iss\":" + JsonString(c.Iss),
            "\"aud\":" + JsonString(c.Aud),
            "\"sub\":" + JsonString(c.Sub),
            "\"jti\":" + JsonString(c.Jti),
            "\"iat\":" + c.Iat,
            "\"nbf\":" + c.Nbf,
            "\"exp\":" + c.Exp,
            "\"room\":" + JsonString(c.Room),
            "\"region\":" + JsonString(c.Region),
        };
        if (!string.IsNullOrEmpty(c.Name)) parts.Add("\"name\":" + JsonString(c.Name));
        if (!string.IsNullOrEmpty(c.Metadata)) parts.Add("\"metadata\":" + JsonString(c.Metadata));
        if (c.Grants is { } g)
        {
            var gp = new List<string>();
            if (g.Publish is { } p) gp.Add("\"publish\":" + Bool(p));
            if (g.Subscribe is { } sub) gp.Add("\"subscribe\":" + Bool(sub));
            // An empty list is kept: it means nothing may be published.
            if (g.Sources is { } src) gp.Add("\"sources\":[" + string.Join(",", src.Select(JsonString)) + "]");
            if (g.Message is { } msg) gp.Add("\"message\":" + Bool(msg));
            parts.Add("\"grants\":{" + string.Join(",", gp) + "}");
        }
        if (c.Moderation is { } mod) parts.Add("\"moderation\":" + Bool(mod));
        if (!string.IsNullOrEmpty(c.MaxResolution)) parts.Add("\"maxResolution\":" + JsonString(c.MaxResolution));
        if (!string.IsNullOrEmpty(c.ModerationMode)) parts.Add("\"moderationMode\":" + JsonString(c.ModerationMode));
        return "{" + string.Join(",", parts) + "}";
    }

    public static string HeaderJson(string keyId) => "{\"alg\":\"EdDSA\",\"typ\":\"JWT\",\"kid\":" + JsonString(keyId) + "}";

    public static string B64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static string B64Url(string s) => B64Url(Encoding.UTF8.GetBytes(s));

    /// <summary>Step 4: base64url(header).base64url(payload), signed with Ed25519.</summary>
    public static string SignClaims(string secret, Claims claims)
    {
        var keyId = KeyIdFromSecret(secret);
        var input = B64Url(HeaderJson(keyId)) + "." + B64Url(PayloadJson(claims with { Iss = keyId, Aud = "rtc" }));
        var signer = new Ed25519Signer();
        signer.Init(true, new Ed25519PrivateKeyParameters(SigningSeed(secret), 0));
        var data = Encoding.ASCII.GetBytes(input);
        signer.BlockUpdate(data, 0, data.Length);
        return input + "." + B64Url(signer.GenerateSignature());
    }

    /// <summary>A token for one participant in one room, valid for ttl seconds (60 to 86400).</summary>
    public static string MintToken(string secret, string room, string identity, int ttl = 600, long? now = null)
    {
        if (!ValidRoom(room))
            throw new ArgumentException("room must be 1-128 characters of A-Z a-z 0-9 _ . : -");
        if (!ValidIdentity(identity))
            throw new ArgumentException("identity must be 1-128 characters of A-Z a-z 0-9 _ . : @ -");
        if (ttl < 60 || ttl > 86400)
            throw new ArgumentException("ttl must be 60 to 86400 seconds");
        var iat = now ?? DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        return SignClaims(secret, new Claims
        {
            Sub = identity,
            Jti = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant(),
            Iat = iat,
            Nbf = iat,
            Exp = iat + ttl,
            Room = room,
            Region = "global",
        });
    }
}
