// The smallest token server: POST /token and GET /healthz, on ASP.NET Core.
using TokenServer;

var builder = WebApplication.CreateBuilder(args);
var port = Environment.GetEnvironmentVariable("PORT");
builder.WebHost.UseUrls($"http://0.0.0.0:{(string.IsNullOrEmpty(port) ? "8080" : port)}");
var app = builder.Build();

var secret = Environment.GetEnvironmentVariable("PURPLEUME_API_SECRET");
var passcode = Environment.GetEnvironmentVariable("ROOM_PASSCODE");

app.MapGet("/healthz", () => Results.Json(new { ok = true }));
app.MapPost("/token", async (HttpRequest request, HttpResponse response) =>
{
    var buffer = new char[4097];
    using var reader = new StreamReader(request.Body);
    var read = await reader.ReadBlockAsync(buffer, 0, buffer.Length);
    if (read > 4096) return Results.Json(new { error = "Too large" }, statusCode: 413);
    var (status, body) = Issue.Handle(new string(buffer, 0, read), secret, passcode);
    response.Headers.CacheControl = "no-store";
    return Results.Json(body, statusCode: status);
});

app.Run();
