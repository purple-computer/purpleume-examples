using System.Text;
using System.Text.Json;
using TokenServer;
using Xunit;

public class TokenTests
{
    private static readonly string TestData = Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "..", "testdata");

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
        Assert.Equal(Str(v, "token"), PurpleumeToken.SignClaims(secret, ClaimsOf(c)));
    }

    private static readonly string Secret = JsonDocument.Parse(File.ReadAllText(Path.Combine(TestData, "token_vectors.json")))
        .RootElement.GetProperty("vectors")[0].GetProperty("secret").GetString()!;

    private static JsonElement Payload(string token)
    {
        var part = token.Split('.')[1].Replace('-', '+').Replace('_', '/');
        part = part.PadRight(part.Length + (4 - part.Length % 4) % 4, '=');
        return JsonDocument.Parse(Convert.FromBase64String(part)).RootElement;
    }

    [Fact]
    public void MintSetsTheTimesAndTheRegion()
    {
        var c = Payload(PurpleumeToken.MintToken(Secret, "standup", "user-42", 600, 1794700800));
        Assert.Equal(1794700800, c.GetProperty("iat").GetInt64());
        Assert.Equal(1794701400, c.GetProperty("exp").GetInt64());
        Assert.Equal("global", c.GetProperty("region").GetString());
    }

    [Fact]
    public void MintRefusesBadInput()
    {
        Assert.Throws<ArgumentException>(() => PurpleumeToken.MintToken("pum_sk_nope", "a", "b"));
        Assert.Throws<ArgumentException>(() => PurpleumeToken.MintToken(Secret, "no spaces", "b"));
        Assert.Throws<ArgumentException>(() => PurpleumeToken.MintToken(Secret, "a", "b", ttl: 30));
    }

    private const string Passcode = "correct horse battery";

    [Fact]
    public void TokenNeedsThePasscode()
    {
        Assert.Equal(401, Issue.Handle("""{"room":"standup","passcode":"wrong passcode!"}""", Secret, Passcode).Status);
        Assert.Equal(400, Issue.Handle("not json", Secret, Passcode).Status);
        Assert.Equal(400, Issue.Handle("""{"room":"bad room","passcode":"correct horse battery"}""", Secret, Passcode).Status);
        Assert.Equal(500, Issue.Handle("{}", "", Passcode).Status);
        Assert.Equal(500, Issue.Handle("{}", Secret, "short").Status);
    }

    [Fact]
    public void TheServerChoosesTheIdentity()
    {
        var (status, body) = Issue.Handle("""{"room":"standup","passcode":"correct horse battery","identity":"admin"}""", Secret, Passcode);
        Assert.Equal(200, status);
        var c = Payload(body["token"]);
        Assert.Equal("standup", c.GetProperty("room").GetString());
        Assert.Equal(body["identity"], c.GetProperty("sub").GetString());
        Assert.Matches("^guest-[0-9a-f]{8}$", body["identity"]);
    }
}
