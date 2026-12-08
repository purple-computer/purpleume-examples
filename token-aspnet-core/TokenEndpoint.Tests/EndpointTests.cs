// The HTTP side: sign-in, the room policy and the grants in the token, with
// the app running in memory (WebApplicationFactory). No request goes to purpleUMe.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

public class EndpointTests : IClassFixture<EndpointTests.App>
{
    public const string HostPasscode = "host passcode 123";
    public const string ViewerPasscode = "viewer passcode 456";

    public static readonly string Secret = JsonDocument.Parse(File.ReadAllText(Path.Combine(TokenVectorTests.TestData, "token_vectors.json")))
        .RootElement.GetProperty("vectors")[0].GetProperty("secret").GetString()!;

    public sealed class App : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseSetting("PURPLEUME_API_SECRET", Secret);
            builder.UseSetting("HOST_PASSCODE", HostPasscode);
            builder.UseSetting("VIEWER_PASSCODE", ViewerPasscode);
            builder.UseSetting("ROOMS", "lobby,standup");
        }
    }

    private readonly App _app;

    public EndpointTests(App app) => _app = app;

    private HttpClient Client() => _app.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });

    private static async Task<HttpClient> SignedIn(HttpClient client, string passcode)
    {
        var res = await client.PostAsJsonAsync("/api/login", new { name = "Ada", passcode });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return client;
    }

    private static JsonElement Payload(string token)
    {
        var part = token.Split('.')[1].Replace('-', '+').Replace('_', '/');
        part = part.PadRight(part.Length + (4 - part.Length % 4) % 4, '=');
        return JsonDocument.Parse(Convert.FromBase64String(part)).RootElement;
    }

    private static async Task<JsonElement> TokenClaims(HttpResponseMessage res)
    {
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var body = await res.Content.ReadFromJsonAsync<JsonElement>();
        return Payload(body.GetProperty("token").GetString()!);
    }

    [Fact]
    public async Task HealthzAnswers200()
    {
        Assert.Equal(HttpStatusCode.OK, (await Client().GetAsync("/healthz")).StatusCode);
    }

    [Fact]
    public async Task AWrongPasscodeDoesNotSignIn()
    {
        var c = Client();
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.PostAsJsonAsync("/api/login", new { name = "Ada", passcode = "nope" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync("/api/login", new { name = "", passcode = HostPasscode })).StatusCode);
    }

    [Fact]
    public async Task TheTokenNeedsASession()
    {
        Assert.Equal(HttpStatusCode.Unauthorized, (await Client().PostAsync("/api/rooms/lobby/token", null)).StatusCode);
    }

    [Fact]
    public async Task AHostGetsHostGrantsForAnAllowedRoom()
    {
        var c = await SignedIn(Client(), HostPasscode);
        var res = await c.PostAsync("/api/rooms/standup/token", null);
        Assert.Equal("no-store", res.Headers.CacheControl?.ToString());
        var claims = await TokenClaims(res);
        Assert.Equal("standup", claims.GetProperty("room").GetString());
        Assert.Matches("^user-[0-9a-f]{12}$", claims.GetProperty("sub").GetString());
        Assert.Equal("Ada", claims.GetProperty("name").GetString());
        Assert.Equal("global", claims.GetProperty("region").GetString());
        Assert.Equal(600, claims.GetProperty("exp").GetInt64() - claims.GetProperty("iat").GetInt64());
        Assert.Equal("""{"publish":true,"subscribe":true,"sources":["camera","microphone","screen"],"message":false}""", claims.GetProperty("grants").GetRawText());
    }

    [Fact]
    public async Task TheIdentityStaysTheSameWithinASession()
    {
        var c = await SignedIn(Client(), HostPasscode);
        var a = await TokenClaims(await c.PostAsync("/api/rooms/lobby/token", null));
        var b = await TokenClaims(await c.PostAsync("/api/rooms/lobby/token", null));
        Assert.Equal(a.GetProperty("sub").GetString(), b.GetProperty("sub").GetString());
        Assert.NotEqual(a.GetProperty("jti").GetString(), b.GetProperty("jti").GetString());
    }

    [Fact]
    public async Task AViewerCannotPublish()
    {
        var c = await SignedIn(Client(), ViewerPasscode);
        var claims = await TokenClaims(await c.PostAsync("/api/rooms/lobby/token", null));
        Assert.Equal("""{"publish":false,"subscribe":true,"sources":[],"message":false}""", claims.GetProperty("grants").GetRawText());
    }

    [Fact]
    public async Task OtherRoomsAreForbidden()
    {
        var c = await SignedIn(Client(), HostPasscode);
        Assert.Equal(HttpStatusCode.Forbidden, (await c.PostAsync("/api/rooms/other/token", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await c.PostAsync("/api/rooms/bad%20room/token", null)).StatusCode);
    }

    [Fact]
    public async Task AForgedCookieIsIgnored()
    {
        var c = Client();
        c.DefaultRequestHeaders.Add("Cookie", "session=CfDJ8forged");
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.PostAsync("/api/rooms/lobby/token", null)).StatusCode);
    }

    [Fact]
    public async Task SigningOutEndsTheSession()
    {
        var c = await SignedIn(Client(), HostPasscode);
        Assert.Equal(HttpStatusCode.NoContent, (await c.PostAsync("/api/logout", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.PostAsync("/api/rooms/lobby/token", null)).StatusCode);
    }
}

public class NotConfiguredTests
{
    [Fact]
    public async Task WithoutSettingsHealthzWorksAndLoginSaysWhatIsMissing()
    {
        using var app = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("PURPLEUME_API_SECRET", "");
            b.UseSetting("HOST_PASSCODE", "");
        });
        var c = app.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await c.GetAsync("/healthz")).StatusCode);
        Assert.Equal(HttpStatusCode.InternalServerError, (await c.PostAsJsonAsync("/api/login", new { name = "Ada", passcode = "x" })).StatusCode);
    }
}
