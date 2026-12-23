// The token server in C#: an ASP.NET Core minimal API that answers the same
// requests as server.mjs. There is no purpleUMe SDK for .NET; the token comes
// from one HTTPS request, POST /v1/tokens (https://purpleume.com/docs/api/).
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Extensions.FileProviders;

var builder = WebApplication.CreateBuilder(args);
var port = builder.Configuration["PORT"];
builder.WebHost.UseUrls($"http://0.0.0.0:{(string.IsNullOrEmpty(port) ? "3000" : port)}");

// From the environment: PURPLEUME_API_SECRET (pum_sk_...), in place of the
// ACS connection string. It never leaves the server.
var apiSecret = builder.Configuration["PURPLEUME_API_SECRET"] ?? "";

builder.Services.AddHttpClient("purpleume", http =>
{
    http.BaseAddress = new Uri("https://api.purpleume.com/");
    http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", apiSecret);
    http.Timeout = TimeSpan.FromSeconds(15);
});

// Your sign-in: ASP.NET Core Identity, Microsoft Entra ID or whatever you use
// today. This sample has a cookie and POST /api/session below as a stand-in.
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(o =>
{
    o.Cookie.Name = "demo_session";
    o.Cookie.SameSite = SameSiteMode.Lax;
    o.ExpireTimeSpan = TimeSpan.FromHours(8);
    // An API answers 401 instead of redirecting to a sign-in page.
    o.Events.OnRedirectToLogin = ctx => { ctx.Response.StatusCode = 401; return ctx.Response.WriteAsJsonAsync(new { error = "sign in first" }); };
});
builder.Services.AddAuthorization();

// 20 requests a minute per client address.
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.OnRejected = async (ctx, ct) => await ctx.HttpContext.Response.WriteAsJsonAsync(new { error = "too many requests, slow down" }, ct);
    o.AddPolicy("per-ip", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(1) }));
});
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    o.KnownNetworks.Clear();
    o.KnownProxies.Clear();
});

var app = builder.Build();
if (apiSecret == "") app.Logger.LogWarning("PURPLEUME_API_SECRET is not set: /api/token will answer 500.");
// Only behind a proxy that writes X-Forwarded-For itself.
if (app.Configuration["TRUST_PROXY"] == "1") app.UseForwardedHeaders();

// The page that `npm run build` wrote to dist/.
var dist = Path.GetFullPath(Path.Combine(app.Environment.ContentRootPath, "..", "..", "dist"));
if (Directory.Exists(dist))
{
    var files = new PhysicalFileProvider(dist);
    app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = files });
    app.UseStaticFiles(new StaticFileOptions { FileProvider = files });
}
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();

app.MapGet("/healthz", () => Results.Text("ok"));

// Stand-in for your sign-in: it lets anyone in under any name.
app.MapPost("/api/session", async (SessionRequest body, HttpContext http) =>
{
    var name = (body.Name ?? "").Trim();
    if (name.Length is 0 or > 40 || name.Any(char.IsControl)) return Error(400, "name: 1 to 40 characters");
    var id = http.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? $"user-{Guid.NewGuid()}";
    await http.SignInAsync(new ClaimsPrincipal(new ClaimsIdentity(
        [new Claim(ClaimTypes.NameIdentifier, id), new Claim(ClaimTypes.Name, name)],
        CookieAuthenticationDefaults.AuthenticationScheme)));
    return Results.Ok(new { id, name });
}).RequireRateLimiting("per-ip");

// purpleume:excerpt start
// Was:
//   var identityClient = new CommunicationIdentityClient(connectionString);
//   var token = await identityClient.GetTokenAsync(user, [CommunicationTokenScope.VoIP]);
app.MapPost("/api/token", async (TokenRequest body, ClaimsPrincipal user, IHttpClientFactory clients, HttpContext http, CancellationToken ct) =>
{
    if (apiSecret == "") return Error(500, "Set PURPLEUME_API_SECRET on the server");
    var room = (body.Room ?? "").Trim().ToLowerInvariant();
    if (!Regex.IsMatch(room, @"\A[a-z0-9][a-z0-9-]{2,63}\z")) return Error(400, "room: 3 to 64 lowercase letters, digits or dashes");
    // Look up in your database whether this user may enter this room, and answer 403 if not.

    using var response = await clients.CreateClient("purpleume").PostAsJsonAsync("v1/tokens", new
    {
        room,
        identity = user.FindFirstValue(ClaimTypes.NameIdentifier), // your own user id
        name = user.Identity?.Name,
        ttl = 600, // seconds to join; people already in the room stay connected
        grants = new { publish = true, subscribe = true, sources = new[] { "camera", "microphone" }, message = false },
    }, ct);
    if (!response.IsSuccessStatusCode)
    {
        // {"error": {"code", "message", "requestId"}}: for your log, not for the browser.
        app.Logger.LogError("POST /v1/tokens answered {Status}: {Body}", (int)response.StatusCode, await response.Content.ReadAsStringAsync(ct));
        return Error(502, "could not get a token");
    }
    var created = await response.Content.ReadFromJsonAsync<JsonElement>(ct);
    http.Response.Headers.CacheControl = "no-store";
    return Results.Ok(new { token = created.GetProperty("token").GetString(), room });
}).RequireAuthorization().RequireRateLimiting("per-ip"); // no token without a signed-in user
// purpleume:excerpt end

app.Run();

static IResult Error(int status, string message) => Results.Json(new { error = message }, statusCode: status);

record SessionRequest(string? Name);
record TokenRequest(string? Room);

/// <summary>For WebApplicationFactory in the tests.</summary>
public partial class Program;
