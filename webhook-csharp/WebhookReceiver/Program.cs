// A purpleUMe webhook receiver on ASP.NET Core: POST /webhooks/purpleume and
// GET /healthz. It verifies the signature on the raw body, records each event
// id once, answers 202 at once, and leaves the work to EventWorker.
using System.Text.Json;
using WebhookReceiver;

var builder = WebApplication.CreateBuilder(args);
var port = builder.Configuration["PORT"];
builder.WebHost.UseUrls($"http://0.0.0.0:{(string.IsNullOrEmpty(port) ? "8080" : port)}");

// Environment variables (or another configuration source in production, such
// as a key vault). Both secrets stay on the server.
var webhookSecret = builder.Configuration["PURPLEUME_WEBHOOK_SECRET"] ?? "";
var apiSecret = builder.Configuration["PURPLEUME_API_SECRET"] ?? "";
var eventsDb = builder.Configuration["EVENTS_DB"] is { Length: > 0 } path ? path : "events.db";

builder.Services.AddSingleton(new EventStore(eventsDb));
builder.Services.AddSingleton<EventQueue>();
builder.Services.AddSingleton<WebhookActions>();
builder.Services.AddHostedService<EventWorker>();
if (apiSecret != "")
{
    // Optional: with an API key secret, flagged participants are removed and banned.
    builder.Services.AddHttpClient<PurpleumeApi>(http =>
    {
        http.BaseAddress = PurpleumeApi.BaseAddress;
        http.DefaultRequestHeaders.Authorization = new("Bearer", apiSecret);
        http.Timeout = TimeSpan.FromSeconds(15);
    });
}

var app = builder.Build();
if (webhookSecret == "") app.Logger.LogError("Set PURPLEUME_WEBHOOK_SECRET (see .env.example); webhooks are refused until then.");

app.MapGet("/healthz", () => Results.Json(new { ok = true }));

const int MaxBodyBytes = 1 << 20;

app.MapPost("/webhooks/purpleume", async (HttpRequest request, EventStore store, EventQueue queue, ILogger<Program> log) =>
{
    if (webhookSecret == "") return Results.StatusCode(500);

    // The signature covers the exact bytes that were sent, so read them
    // ourselves, before anything parses or binds the body.
    using var buffer = new MemoryStream();
    var chunk = new byte[16 * 1024];
    int read;
    while ((read = await request.Body.ReadAsync(chunk, request.HttpContext.RequestAborted)) > 0)
    {
        if (buffer.Length + read > MaxBodyBytes) return Results.StatusCode(413);
        buffer.Write(chunk, 0, read);
    }
    // purpleume:excerpt start
    var rawBody = buffer.ToArray();

    var result = WebhookSignature.Verify(rawBody, request.Headers[WebhookSignature.Header], webhookSecret, DateTimeOffset.UtcNow);
    if (result != SignatureResult.Valid)
    {
        log.LogWarning("Rejected a delivery: {Result}", result);
        return Results.BadRequest(new { error = "invalid signature" });
    }

    // Only now is the body trusted enough to parse.
    string id, type;
    long? created;
    try
    {
        using var doc = JsonDocument.Parse(rawBody);
        var root = doc.RootElement;
        id = root.GetProperty("id").GetString() ?? "";
        type = root.GetProperty("type").GetString() ?? "";
        created = root.TryGetProperty("created", out var c) && c.TryGetInt64(out var n) ? n : null;
    }
    catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException)
    {
        id = type = "";
        created = null;
    }
    if (id == "" || type == "") return Results.BadRequest(new { error = "not a purpleUMe event" });

    // Deliveries can repeat (retries, resends). The primary key on the id
    // lets only the first one in; the others are answered 2xx so the retries stop.
    var stored = new StoredEvent(id, type, System.Text.Encoding.UTF8.GetString(rawBody));
    if (!store.TryAdd(id, type, created, stored.Body))
    {
        log.LogInformation("duplicate {Id}, skipped", id);
        return Results.Ok();
    }
    log.LogInformation("accepted {Id} {Type}", id, type);
    await queue.Writer.WriteAsync(stored, request.HttpContext.RequestAborted);
    return Results.Accepted();
    // purpleume:excerpt end
});

app.Run();

// For WebApplicationFactory<Program> in the tests.
public partial class Program;
