// The signer must produce the test vectors of the purpleUMe SDKs byte for
// byte: key derivation, header, payload JSON and the whole token.
using System.Text;
using System.Text.Json;
using TokenEndpoint;
using Xunit;

public class TokenVectorTests
{
    internal static readonly string TestData = Path.Combine(AppContext.BaseDirectory, "testdata");

    public static IEnumerable<object[]> Vectors() =>
        new[] { "token_vectors.json", "extra_token_vectors.json" }
            .SelectMany(f => JsonDocument.Parse(File.ReadAllText(Path.Combine(TestData, f), Encoding.UTF8)).RootElement.GetProperty("vectors").EnumerateArray())
            .Select(v => new object[] { v.GetProperty("name").GetString()!, v.GetRawText() });

    private static string? Str(JsonElement e, string name) => e.TryGetProperty(name, out var v) ? v.GetString() : null;

    private static bool? Flag(JsonElement e, string name) => e.TryGetProperty(name, out var v) ? v.GetBoolean() : null;

    private static Claims ClaimsOf(JsonElement c)
    {
        Grants? grants = null;
        if (c.TryGetProperty("grants", out var g))
        {
            var sources = g.TryGetProperty("sources", out var s) ? s.EnumerateArray().Select(x => x.GetString()!).ToList() : null;
            grants = new Grants(Flag(g, "publish"), Flag(g, "subscribe"), sources, Flag(g, "message"));
        }
        return new Claims
        {
            Iss = Str(c, "iss")!, Aud = Str(c, "aud")!, Sub = Str(c, "sub")!, Jti = Str(c, "jti")!,
            Iat = c.GetProperty("iat").GetInt64(), Nbf = c.GetProperty("nbf").GetInt64(), Exp = c.GetProperty("exp").GetInt64(),
            Room = Str(c, "room")!, Region = Str(c, "region")!, Name = Str(c, "name"), Metadata = Str(c, "metadata"),
            Grants = grants, Moderation = Flag(c, "moderation"),
            MaxResolution = Str(c, "maxResolution"), ModerationMode = Str(c, "moderationMode"),
        };
    }

    [Fact]
    public void TheVectorFilesAreThere()
    {
        Assert.True(Vectors().Count() >= 10, "testdata/ should hold the SDK vectors");
    }

    [Theory]
    [MemberData(nameof(Vectors))]
    public void MatchesTheVector(string name, string json)
    {
        Assert.NotEmpty(name);
        var v = JsonDocument.Parse(json).RootElement;
        var secret = Str(v, "secret")!;
        var c = v.GetProperty("claims");
        Assert.Equal(Str(c, "iss"), PurpleumeToken.KeyIdFromSecret(secret));
        if (Str(v, "keyMaterialHex") is { } material)
        {
            Assert.Equal(material, Convert.ToHexString(PurpleumeToken.KeyMaterial(secret)).ToLowerInvariant());
            Assert.Equal(Str(v, "ed25519SeedHex"), Convert.ToHexString(PurpleumeToken.SigningSeed(secret)).ToLowerInvariant());
            Assert.Equal(Str(v, "publicKey"), PurpleumeToken.PublicKey(secret));
            Assert.Equal(Str(v, "headerJson"), PurpleumeToken.HeaderJson(Str(c, "iss")!));
        }
        Assert.Equal(Str(v, "payloadJson"), PurpleumeToken.PayloadJson(ClaimsOf(c)));
        // The whole token, byte for byte.
        Assert.Equal(Str(v, "token"), PurpleumeToken.SignClaims(secret, ClaimsOf(c)));
    }
}
