using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using InterviewRooms;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

/// <summary>
/// Runs the whole application in memory. The purpleUMe REST API is a stand-in
/// that records each request and answers as the API does.
/// </summary>
public sealed class EndpointTests : IDisposable
{
    private const string Passcode = "correct horse battery";
    // A well-formed API key secret from the SDK test vectors. It belongs to no project.
    private const string ApiSecret = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";

    private readonly FakeApi _api = new();
    private readonly TestClock _clock = new(DateTimeOffset.Parse("2026-12-09T10:00:00Z"));
    private readonly WebApplicationFactory<Program> _app;
    private readonly HttpClient _http;

    public EndpointTests()
    {
        _app = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("PURPLEUME_API_SECRET", ApiSecret);
            b.UseSetting("RECRUITER_PASSCODE", Passcode);
            b.ConfigureTestServices(s =>
            {
                s.AddSingleton<TimeProvider>(_clock);
                s.AddHttpClient<PurpleumeClient>().ConfigurePrimaryHttpMessageHandler(() => _api);
            });
        });
        _http = _app.CreateClient();
    }

    public void Dispose() => _app.Dispose();

    private async Task<JsonElement> Book(int minutes = 30)
    {
        var res = await _http.PostAsJsonAsync("/interviews", new { passcode = Passcode, minutes });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return await res.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static string LinkOf(JsonElement booking, string role) => booking.GetProperty("links").GetProperty(role).GetString()!;

    private Task<HttpResponseMessage> AskToken(JsonElement booking, string role, string name = "Aiko", string? seat = null) =>
        _http.PostAsJsonAsync($"/interviews/{booking.GetProperty("id").GetString()}/token", new { link = LinkOf(booking, role), name, seat });

    [Fact]
    public async Task Healthz_and_the_page_answer_200()
    {
        Assert.Equal(HttpStatusCode.OK, (await _http.GetAsync("/healthz")).StatusCode);
        var page = await _http.GetStringAsync("/");
        Assert.Contains("@purpleume/rtc@0.1.0-beta.4", page);
    }

    [Fact]
    public async Task Booking_needs_the_passcode_and_gives_four_links()
    {
        var wrong = await _http.PostAsJsonAsync("/interviews", new { passcode = "nope", minutes = 30 });
        Assert.Equal(HttpStatusCode.Forbidden, wrong.StatusCode);
        var b = await Book();
        Assert.StartsWith("interview-", b.GetProperty("room").GetString());
        Assert.Equal(new[] { "lead", "interviewer", "candidate", "observer" }, b.GetProperty("links").EnumerateObject().Select(p => p.Name));
    }

    [Fact]
    public async Task The_candidate_gets_a_token_from_POST_v1_tokens_with_camera_microphone_and_screen()
    {
        var b = await Book();
        var res = await AskToken(b, "candidate");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var body = await res.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("tok_1", body.GetProperty("token").GetString());
        Assert.StartsWith("candidate-", body.GetProperty("identity").GetString());

        var sent = Assert.Single(_api.Requests, r => r.Path == "/v1/tokens");
        Assert.Equal("POST", sent.Method);
        Assert.Equal($"Bearer {ApiSecret}", sent.Authorization);
        var json = JsonDocument.Parse(sent.Body).RootElement;
        Assert.Equal(b.GetProperty("room").GetString(), json.GetProperty("room").GetString());
        Assert.Equal("Aiko", json.GetProperty("name").GetString());
        Assert.Equal(600, json.GetProperty("ttl").GetInt32());
        Assert.True(json.GetProperty("grants").GetProperty("publish").GetBoolean());
        Assert.Equal(new[] { "camera", "microphone", "screen" }, json.GetProperty("grants").GetProperty("sources").EnumerateArray().Select(e => e.GetString()));
    }

    [Fact]
    public async Task The_observer_cannot_publish()
    {
        var b = await Book();
        Assert.Equal(HttpStatusCode.OK, (await AskToken(b, "observer")).StatusCode);
        var grants = JsonDocument.Parse(_api.Requests.Single(r => r.Path == "/v1/tokens").Body).RootElement.GetProperty("grants");
        Assert.False(grants.GetProperty("publish").GetBoolean());
        Assert.False(grants.TryGetProperty("sources", out _));
    }

    [Fact]
    public async Task A_seat_brings_back_the_same_identity_and_cannot_be_taken_to_another_role()
    {
        var b = await Book();
        var first = await (await AskToken(b, "candidate")).Content.ReadFromJsonAsync<JsonElement>();
        var seat = first.GetProperty("seat").GetString();
        var again = await (await AskToken(b, "candidate", seat: seat)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(first.GetProperty("identity").GetString(), again.GetProperty("identity").GetString());
        Assert.Equal(HttpStatusCode.BadRequest, (await AskToken(b, "lead", seat: seat)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await AskToken(b, "candidate", seat: seat + "x")).StatusCode);
    }

    [Fact]
    public async Task A_forged_link_or_another_interview_is_refused()
    {
        var b = await Book();
        var other = await Book();
        var id = b.GetProperty("id").GetString();
        var forged = LinkOf(b, "candidate").Replace(".candidate.", ".lead.");
        Assert.Equal(HttpStatusCode.Forbidden, (await _http.PostAsJsonAsync($"/interviews/{id}/token", new { link = forged, name = "x" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await _http.PostAsJsonAsync($"/interviews/{id}/token", new { link = LinkOf(other, "lead"), name = "x" })).StatusCode);
        Assert.DoesNotContain(_api.Requests, r => r.Path == "/v1/tokens");
    }

    [Fact]
    public async Task Links_work_only_from_ten_minutes_before_until_ten_minutes_after_the_slot()
    {
        var start = _clock.Now.AddHours(1);
        var res = await _http.PostAsJsonAsync("/interviews", new { passcode = Passcode, minutes = 30, startsAt = start });
        var b = await res.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(HttpStatusCode.Forbidden, (await AskToken(b, "candidate")).StatusCode);
        _clock.Now = start.AddMinutes(-9);
        Assert.Equal(HttpStatusCode.OK, (await AskToken(b, "candidate")).StatusCode);
        _clock.Now = start.AddMinutes(30 + 9);
        Assert.Equal(HttpStatusCode.OK, (await AskToken(b, "candidate")).StatusCode);
        _clock.Now = start.AddMinutes(30 + 11);
        Assert.Equal(HttpStatusCode.Forbidden, (await AskToken(b, "candidate")).StatusCode);
    }

    [Fact]
    public async Task Only_the_lead_lists_and_removes_with_a_ban()
    {
        var b = await Book();
        var id = b.GetProperty("id").GetString();
        var room = b.GetProperty("room").GetString();
        _api.Participants = """{"data":[{"sid":"pa_1","identity":"candidate-1","name":"Ken","joinedAt":"2026-12-09T10:01:00Z","tracks":[{"sid":"tr_1","kind":"video","source":"camera","muted":false}]}],"nextCursor":null}""";

        Assert.Equal(HttpStatusCode.Forbidden, (await _http.PostAsJsonAsync($"/interviews/{id}/participants", new { link = LinkOf(b, "interviewer") })).StatusCode);
        var list = await _http.PostAsJsonAsync($"/interviews/{id}/participants", new { link = LinkOf(b, "lead") });
        var people = await list.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("candidate-1", people[0].GetProperty("identity").GetString());
        Assert.Equal("camera", people[0].GetProperty("sources")[0].GetString());

        Assert.Equal(HttpStatusCode.Forbidden, (await _http.PostAsJsonAsync($"/interviews/{id}/remove", new { link = LinkOf(b, "candidate"), identity = "observer-1" })).StatusCode);
        var removed = await _http.PostAsJsonAsync($"/interviews/{id}/remove", new { link = LinkOf(b, "lead"), identity = "observer-1" });
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        var del = Assert.Single(_api.Requests, r => r.Method == "DELETE");
        Assert.Equal($"/v1/rooms/{room}/participants/observer-1?ban=true", del.Path);
    }

    [Fact]
    public async Task API_errors_reach_the_page_by_their_code()
    {
        var b = await Book();
        _api.TokenStatus = HttpStatusCode.Unauthorized;
        var res = await AskToken(b, "candidate");
        Assert.Equal(HttpStatusCode.BadGateway, res.StatusCode);
        Assert.Contains("unauthorized", await res.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task The_closer_closes_rooms_ten_minutes_after_the_slot()
    {
        var b = await Book(minutes: 30);
        var room = b.GetProperty("room").GetString();
        var closer = _app.Services.GetServices<Microsoft.Extensions.Hosting.IHostedService>().OfType<RoomCloser>().Single();

        _clock.Now = _clock.Now.AddMinutes(39);
        await closer.CloseEndedAsync(CancellationToken.None);
        Assert.DoesNotContain(_api.Requests, r => r.Path == $"/v1/rooms/{room}");

        _clock.Now = _clock.Now.AddMinutes(2);
        await closer.CloseEndedAsync(CancellationToken.None);
        Assert.Single(_api.Requests, r => r.Method == "DELETE" && r.Path == $"/v1/rooms/{room}");
        Assert.Equal(HttpStatusCode.Forbidden, (await AskToken(b, "candidate")).StatusCode);

        // Once closed, the next pass sends nothing.
        await closer.CloseEndedAsync(CancellationToken.None);
        Assert.Single(_api.Requests, r => r.Method == "DELETE" && r.Path == $"/v1/rooms/{room}");
    }
}

public sealed class TestClock(DateTimeOffset now) : TimeProvider
{
    public DateTimeOffset Now { get; set; } = now;
    public override DateTimeOffset GetUtcNow() => Now;
}

public sealed record SentRequest(string Method, string Path, string? Authorization, string Body);

/// <summary>Answers like the purpleUMe REST API for the four calls the app makes.</summary>
public sealed class FakeApi : HttpMessageHandler
{
    public ConcurrentQueue<SentRequest> Requests { get; } = new();
    public HttpStatusCode TokenStatus { get; set; } = HttpStatusCode.Created;
    public string Participants { get; set; } = """{"data":[],"nextCursor":null}""";

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(ct);
        var path = request.RequestUri!.PathAndQuery;
        Requests.Enqueue(new SentRequest(request.Method.Method, path, request.Headers.Authorization?.ToString(), body));
        HttpResponseMessage Json(HttpStatusCode s, string json) => new(s) { Content = new StringContent(json, System.Text.Encoding.UTF8, "application/json") };

        if (request.Method == HttpMethod.Post && path == "/v1/tokens")
        {
            return TokenStatus == HttpStatusCode.Created
                ? Json(HttpStatusCode.Created, """{"token":"tok_1","expiresAt":"2026-12-09T10:10:00Z","region":"global","rtcUrl":"wss://global.rtc.purpleume.com/rtc"}""")
                : Json(TokenStatus, """{"error":{"code":"unauthorized","message":"Invalid API key.","requestId":"req_1"}}""");
        }
        if (request.Method == HttpMethod.Get && path.EndsWith("/participants")) return Json(HttpStatusCode.OK, Participants);
        if (request.Method == HttpMethod.Delete) return new HttpResponseMessage(HttpStatusCode.NoContent);
        return Json(HttpStatusCode.NotFound, """{"error":{"code":"not_found","message":"No such route."}}""");
    }
}
