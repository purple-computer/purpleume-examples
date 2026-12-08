using System.Collections.Concurrent;
using System.Net;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using WebhookReceiver;
using Xunit;

/// <summary>
/// Runs the whole application in memory, with a temporary SQLite file, and
/// sends it deliveries signed as purpleUMe signs them.
/// </summary>
public sealed class EndpointTests : IDisposable
{
    private const string Secret = "whsec_test_csharp";
    // A well-formed API key secret from the SDK test vectors. It belongs to no project.
    private const string ApiSecret = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";

    private readonly string _db = Path.Combine(Path.GetTempPath(), $"webhook-csharp-{Guid.NewGuid():N}.db");
    private readonly LogCollector _logs = new();
    private readonly FakeApi _api = new();

    private WebApplicationFactory<Program> App(string webhookSecret = Secret, string apiSecret = "") =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
        {
            b.UseSetting("PURPLEUME_WEBHOOK_SECRET", webhookSecret);
            b.UseSetting("PURPLEUME_API_SECRET", apiSecret);
            b.UseSetting("EVENTS_DB", _db);
            b.ConfigureLogging(l => l.AddProvider(_logs));
            b.ConfigureTestServices(s =>
            {
                if (apiSecret != "") s.AddHttpClient<PurpleumeApi>().ConfigurePrimaryHttpMessageHandler(() => _api);
            });
        });

    private static string Event(string id, string type, string data) =>
        $$"""{"id":"{{id}}","type":"{{type}}","created":{{DateTimeOffset.UtcNow.ToUnixTimeSeconds()}},"region":"global","project":"prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE","apiVersion":"2026-11-15","data":{{data}}}""";

    private const string Joined = """{"room":{"name":"standup","sid":"rm_01JCM4T8Z2Q0V7N3K5R9XB6DYE"},"participant":{"sid":"pa_01JCM4TA1B8F3H6J9M2P5S7VWX","identity":"user-42","name":"Aiko"}}""";

    private static async Task<HttpResponseMessage> Deliver(HttpClient http, string body, string secret = Secret)
    {
        var bytes = Encoding.UTF8.GetBytes(body);
        var req = new HttpRequestMessage(HttpMethod.Post, "/webhooks/purpleume") { Content = new ByteArrayContent(bytes) };
        req.Content.Headers.ContentType = new("application/json");
        req.Headers.TryAddWithoutValidation("Purpleume-Signature", WebhookSignature.Sign(bytes, secret, DateTimeOffset.UtcNow));
        return await http.SendAsync(req);
    }

    private async Task WaitUntil(Func<bool> condition)
    {
        for (var i = 0; i < 100 && !condition(); i++) await Task.Delay(50);
        Assert.True(condition(), "timed out; log:\n" + string.Join("\n", _logs.Lines));
    }

    [Fact]
    public async Task Healthz_answers_200()
    {
        using var app = App();
        var res = await app.CreateClient().GetAsync("/healthz");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
    }

    [Fact]
    public async Task A_signed_event_is_accepted_and_handled_once_even_when_delivered_twice()
    {
        using var app = App();
        var http = app.CreateClient();
        var body = Event("evt_joined_1", "participant.joined", Joined);

        Assert.Equal(HttpStatusCode.Accepted, (await Deliver(http, body)).StatusCode);
        // The retry of the same event: 2xx, so purpleUMe stops, but not handled again.
        Assert.Equal(HttpStatusCode.OK, (await Deliver(http, body)).StatusCode);

        var store = app.Services.GetRequiredService<EventStore>();
        await WaitUntil(() => store.IsHandled("evt_joined_1"));
        await Task.Delay(200);
        Assert.Single(_logs.Lines, l => l.StartsWith("handled evt_joined_1"));
        Assert.Contains(_logs.Lines, l => l.Contains("participant.joined standup user-42"));
    }

    [Fact]
    public async Task A_wrong_signature_is_refused_with_400_and_not_recorded()
    {
        using var app = App();
        var http = app.CreateClient();
        var res = await Deliver(http, Event("evt_forged", "participant.joined", Joined), "whsec_someone_else");
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);

        var unsigned = await http.PostAsync("/webhooks/purpleume", new StringContent(Event("evt_forged", "participant.joined", Joined), Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, unsigned.StatusCode);

        Assert.Empty(app.Services.GetRequiredService<EventStore>().Unhandled());
        Assert.False(app.Services.GetRequiredService<EventStore>().IsHandled("evt_forged"));
    }

    [Fact]
    public async Task An_unknown_event_type_is_accepted()
    {
        using var app = App();
        var res = await Deliver(app.CreateClient(), Event("evt_new", "something.new", "{}"));
        Assert.Equal(HttpStatusCode.Accepted, res.StatusCode);
        await WaitUntil(() => app.Services.GetRequiredService<EventStore>().IsHandled("evt_new"));
    }

    [Fact]
    public async Task Without_the_signing_secret_deliveries_get_500()
    {
        using var app = App(webhookSecret: "");
        var res = await Deliver(app.CreateClient(), Event("evt_x", "webhook.test", """{"message":"hi"}"""));
        Assert.Equal(HttpStatusCode.InternalServerError, res.StatusCode);
    }

    [Fact]
    public async Task A_flagged_participant_is_removed_with_a_ban()
    {
        using var app = App(apiSecret: ApiSecret);
        var flagged = """{"incidentId":"inc_1","room":{"name":"random-7","sid":"rm_1"},"participant":{"sid":"pa_1","identity":"v-flagged"},"track":{"sid":"tr_1","source":"camera"},"category":"sexual","score":0.97,"action":"block","processedIn":"global"}""";
        Assert.Equal(HttpStatusCode.Accepted, (await Deliver(app.CreateClient(), Event("evt_flag", "moderation.flagged", flagged))).StatusCode);

        await WaitUntil(() => app.Services.GetRequiredService<EventStore>().IsHandled("evt_flag"));
        var call = Assert.Single(_api.Requests);
        Assert.Equal(HttpMethod.Delete, call.Method);
        Assert.Equal("https://api.purpleume.com/v1/rooms/random-7/participants/v-flagged?ban=true", call.RequestUri!.ToString());
        Assert.Equal("Bearer " + ApiSecret, call.Headers.Authorization!.ToString());
    }

    [Fact]
    public async Task An_event_accepted_before_a_stop_is_handled_after_the_restart()
    {
        // As if the process had stopped with the event still in the Channel.
        new EventStore(_db).TryAdd("evt_left_over", "participant.left", 1, Event("evt_left_over", "participant.left", """{"room":{"name":"standup","sid":"rm_1"},"participant":{"sid":"pa_1","identity":"user-42"},"reason":"left","durationSeconds":61}"""));

        using var app = App();
        _ = app.CreateClient(); // starts the host
        await WaitUntil(() => app.Services.GetRequiredService<EventStore>().IsHandled("evt_left_over"));
        Assert.Contains(_logs.Lines, l => l.Contains("participant.left standup user-42 (left)"));
    }

    public void Dispose()
    {
        foreach (var f in new[] { _db, _db + "-wal", _db + "-shm" })
        {
            try { File.Delete(f); } catch (IOException) { }
        }
    }

    private sealed class FakeApi : HttpMessageHandler
    {
        public ConcurrentQueue<HttpRequestMessage> RequestsQueue { get; } = new();
        public List<HttpRequestMessage> Requests => RequestsQueue.ToList();

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            RequestsQueue.Enqueue(request);
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NoContent));
        }
    }

    private sealed class LogCollector : ILoggerProvider
    {
        public ConcurrentQueue<string> Queue { get; } = new();
        public List<string> Lines => Queue.ToList();
        public ILogger CreateLogger(string categoryName) => new Collector(Queue);
        public void Dispose() { }

        private sealed class Collector(ConcurrentQueue<string> queue) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
            public bool IsEnabled(LogLevel logLevel) => logLevel >= LogLevel.Information;
            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
            {
                if (IsEnabled(logLevel)) queue.Enqueue(formatter(state, exception));
            }
        }
    }
}
