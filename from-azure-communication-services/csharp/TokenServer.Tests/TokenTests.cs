// The token server in memory (WebApplicationFactory), with a stand-in for
// api.purpleume.com. No request leaves the computer.
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

public class TokenTests
{
    private sealed class FakeApi : HttpMessageHandler
    {
        public List<(HttpMethod Method, string Url, string? Authorization, JsonElement Body)> Requests { get; } = [];
        public HttpStatusCode Status { get; set; } = HttpStatusCode.Created;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Requests.Add((request.Method, request.RequestUri!.ToString(), request.Headers.Authorization?.ToString(),
                JsonDocument.Parse(await request.Content!.ReadAsStringAsync(ct)).RootElement));
            object body = Status == HttpStatusCode.Created
                ? new { token = "the-token", expiresAt = "2026-12-22T00:10:00Z", region = "global", rtcUrl = "wss://example.test/rtc" }
                : new { error = new { code = "unauthorized", message = "detail for the log", requestId = "req_1" } };
            return new HttpResponseMessage(Status) { Content = JsonContent.Create(body) };
        }
    }

    private static (HttpClient Client, FakeApi Api) Start(string secret = "pum_sk_test")
    {
        var api = new FakeApi();
        var app = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("PURPLEUME_API_SECRET", secret);
            b.ConfigureServices(s => s.AddHttpClient("purpleume").ConfigurePrimaryHttpMessageHandler(() => api));
        });
        return (app.CreateClient(), api);
    }

    [Fact]
    public async Task NoTokenWithoutSigningIn()
    {
        var (client, api) = Start();
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync("/api/token", new { room = "standup" })).StatusCode);
        Assert.Empty(api.Requests);
    }

    [Fact]
    public async Task ASignedInUserGetsATokenForTheirOwnIdentity()
    {
        var (client, api) = Start();
        var user = await (await client.PostAsJsonAsync("/api/session", new { name = "Ana" })).Content.ReadFromJsonAsync<JsonElement>();
        // An identity in the request is ignored.
        var response = await client.PostAsJsonAsync("/api/token", new { room = "Standup", identity = "someone-else" });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("the-token", (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString());

        var sent = Assert.Single(api.Requests);
        Assert.Equal((HttpMethod.Post, "https://api.purpleume.com/v1/tokens", "Bearer pum_sk_test"), (sent.Method, sent.Url, sent.Authorization));
        Assert.Equal("standup", sent.Body.GetProperty("room").GetString());
        Assert.Equal(user.GetProperty("id").GetString(), sent.Body.GetProperty("identity").GetString());
        Assert.Equal("Ana", sent.Body.GetProperty("name").GetString());
        Assert.Equal("""{"publish":true,"subscribe":true,"sources":["camera","microphone"],"message":false}""", sent.Body.GetProperty("grants").GetRawText());
    }

    [Fact]
    public async Task TheIdentityStaysTheSameForAReconnect()
    {
        var (client, api) = Start();
        await client.PostAsJsonAsync("/api/session", new { name = "Ana" });
        await client.PostAsJsonAsync("/api/token", new { room = "standup" });
        await client.PostAsJsonAsync("/api/token", new { room = "standup" });
        Assert.Single(api.Requests.Select(r => r.Body.GetProperty("identity").GetString()).Distinct());
    }

    [Fact]
    public async Task BadInputAndErrorsOfTheApi()
    {
        var (client, api) = Start();
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/session", new { name = "" })).StatusCode);
        await client.PostAsJsonAsync("/api/session", new { name = "Ana" });
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync("/api/token", new { room = "../admin" })).StatusCode);
        Assert.Empty(api.Requests);
        api.Status = HttpStatusCode.Unauthorized;
        var response = await client.PostAsJsonAsync("/api/token", new { room = "standup" });
        Assert.Equal(HttpStatusCode.BadGateway, response.StatusCode);
        Assert.DoesNotContain("detail for the log", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task WithoutTheSecretHealthzStillAnswers()
    {
        var (client, _) = Start("");
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/healthz")).StatusCode);
        await client.PostAsJsonAsync("/api/session", new { name = "Ana" });
        Assert.Equal(HttpStatusCode.InternalServerError, (await client.PostAsJsonAsync("/api/token", new { room = "standup" })).StatusCode);
    }
}
