// Interview rooms on ASP.NET Core minimal APIs and the purpleUMe REST API.
//
//   GET  /healthz                         200, for the platform
//   POST /interviews                      a recruiter books a slot and gets the links (passcode)
//   POST /interviews/{id}/token           a token for the person holding a link, inside the slot
//   POST /interviews/{id}/participants    the lead interviewer sees who is in the room
//   POST /interviews/{id}/remove          the lead interviewer removes someone (with a ban)
//   everything else                       wwwroot/index.html, the page
using System.Security.Cryptography;
using System.Text;
using System.Threading.RateLimiting;
using InterviewRooms;
using Microsoft.AspNetCore.RateLimiting;

var builder = WebApplication.CreateBuilder(args);
var port = builder.Configuration["PORT"];
builder.WebHost.UseUrls($"http://0.0.0.0:{(string.IsNullOrEmpty(port) ? "8080" : port)}");

// From the environment (or user secrets locally, a key vault in production).
var options = new PurpleumeOptions { ApiSecret = builder.Configuration["PURPLEUME_API_SECRET"] ?? "" };
var passcode = builder.Configuration["RECRUITER_PASSCODE"] ?? "";

builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<InterviewStore>();
// The HMAC key of the links comes from the API key secret: links stop working when it changes.
builder.Services.AddSingleton(new Signer(options.ApiSecret));
builder.Services.AddHttpClient<PurpleumeClient>(http =>
{
    http.BaseAddress = options.BaseAddress;
    http.DefaultRequestHeaders.Authorization = new("Bearer", options.ApiSecret);
    http.Timeout = TimeSpan.FromSeconds(15);
});
builder.Services.AddHostedService<RoomCloser>();
// 20 requests a minute per client address on the routes that take a passcode or a link.
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("per-ip", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(1) }));
});

var app = builder.Build();
if (options.ApiSecret == "") app.Logger.LogError("Set PURPLEUME_API_SECRET (see .env.example).");
if (passcode.Length < 12) app.Logger.LogError("Set RECRUITER_PASSCODE to 12 or more characters (see .env.example).");

app.UseDefaultFiles();
app.UseStaticFiles();
app.UseRateLimiter();

app.MapGet("/healthz", () => Results.Json(new { ok = true }));

var api = app.MapGroup("/interviews").RequireRateLimiting("per-ip");

api.MapPost("/", (BookRequest req, InterviewStore interviews, Signer signer, TimeProvider clock) =>
{
    if (passcode.Length < 12) return Error(500, "Set RECRUITER_PASSCODE on the server");
    if (!Endpoints.SameText(req.Passcode, passcode)) return Error(403, "wrong passcode");
    if (req.Minutes is < 5 or > 240) return Error(400, "minutes: 5 to 240");
    var startsAt = req.StartsAt ?? clock.GetUtcNow();
    var interview = new Interview(Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant(), startsAt, startsAt.AddMinutes(req.Minutes));
    interviews.Add(interview);
    return Results.Json(new
    {
        id = interview.Id,
        room = interview.Room,
        startsAt = interview.StartsAt,
        endsAt = interview.EndsAt,
        links = Enum.GetValues<Role>().ToDictionary(Roles.Name, r => signer.Link(interview.Id, r)),
    });
});

api.MapPost("/{id}/token", async (string id, TokenAsk req, InterviewStore interviews, Signer signer, PurpleumeClient purpleume, TimeProvider clock, CancellationToken ct) =>
{
    if (options.ApiSecret == "") return Error(500, "Set PURPLEUME_API_SECRET on the server");
    var interview = interviews.Get(id);
    if (interview is null || signer.RoleOf(id, req.Link) is not Role role) return Error(403, "link: not an interview of this server");
    // Links work from shortly before the slot until the grace period after it.
    var now = clock.GetUtcNow();
    if (now < interview.StartsAt - Endpoints.Early) return Error(403, $"the interview opens at {interview.StartsAt - Endpoints.Early:u}");
    if (now > interview.EndsAt + Endpoints.Grace) return Error(403, "the interview has ended");
    var name = (req.Name ?? "").Trim();
    if (name.Length is 0 or > 64) return Error(400, "name: 1 to 64 characters");

    // A new identity per join, or the one in the seat when the SDK reconnects.
    var identity = req.Seat is null ? $"{Roles.Name(role)}-{Guid.NewGuid():N}" : signer.IdentityOf(interview.Room, role, req.Seat);
    if (identity is null) return Error(400, "seat: not for this interview");
    try
    {
        var token = await purpleume.CreateTokenAsync(new TokenRequest(interview.Room, identity, name, Endpoints.TokenTtl, Roles.GrantsOf(role)), ct);
        return Results.Json(new { token = token.Token, identity, role = Roles.Name(role), seat = signer.Seat(interview.Room, identity) });
    }
    catch (PurpleumeApiException ex)
    {
        app.Logger.LogError("POST /v1/tokens: {Error} ({RequestId})", ex.Message, ex.RequestId);
        return Error(502, $"purpleUMe answered {ex.Code}");
    }
});

api.MapPost("/{id}/participants", async (string id, LeadAsk req, InterviewStore interviews, Signer signer, PurpleumeClient purpleume, CancellationToken ct) =>
{
    if (interviews.Get(id) is not Interview interview) return Error(404, "no such interview");
    if (signer.RoleOf(id, req.Link) != Role.Lead) return Error(403, "only the lead interviewer");
    var people = await purpleume.ListParticipantsAsync(interview.Room, ct);
    return Results.Json(people.Select(p => new { p.Identity, p.Name, p.JoinedAt, sources = p.Tracks.Select(t => t.Source) }));
});

api.MapPost("/{id}/remove", async (string id, RemoveAsk req, InterviewStore interviews, Signer signer, PurpleumeClient purpleume, CancellationToken ct) =>
{
    if (interviews.Get(id) is not Interview interview) return Error(404, "no such interview");
    if (signer.RoleOf(id, req.Link) != Role.Lead) return Error(403, "only the lead interviewer");
    if (string.IsNullOrEmpty(req.Identity)) return Error(400, "identity missing");
    // The ban keeps them out until their token expires (TokenTtl).
    var removed = await purpleume.RemoveParticipantAsync(interview.Room, req.Identity, ban: true, ct);
    return removed ? Results.NoContent() : Error(404, "not in the room");
});

app.MapFallbackToFile("index.html");

app.Run();

static IResult Error(int status, string message) => Results.Json(new { error = message }, statusCode: status);

public sealed record BookRequest(string? Passcode, DateTimeOffset? StartsAt, int Minutes = 30);
public sealed record TokenAsk(string? Link, string? Name, string? Seat);
public sealed record LeadAsk(string? Link);
public sealed record RemoveAsk(string? Link, string? Identity);

public static class Endpoints
{
    /// <summary>Links work this long before the slot starts...</summary>
    public static readonly TimeSpan Early = TimeSpan.FromMinutes(10);
    /// <summary>...and this long after it ends; then RoomCloser closes the room.</summary>
    public static readonly TimeSpan Grace = TimeSpan.FromMinutes(10);
    /// <summary>Seconds a token may be used to join. People in the room stay connected after it.</summary>
    public const int TokenTtl = 600;

    public static bool SameText(string? given, string want) =>
        CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(given ?? "")), SHA256.HashData(Encoding.UTF8.GetBytes(want)));
}

// For WebApplicationFactory<Program> in the tests.
public partial class Program;
