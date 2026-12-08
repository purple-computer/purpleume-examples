// A purpleUMe token endpoint on ASP.NET Core: cookie sign-in, a room policy,
// and POST /api/rooms/{room}/token. Tokens are signed locally (PurpleumeToken.cs).
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.Options;
using TokenEndpoint;

var builder = WebApplication.CreateBuilder(args);
var port = builder.Configuration["PORT"];
builder.WebHost.UseUrls($"http://0.0.0.0:{(string.IsNullOrEmpty(port) ? "3000" : port)}");

// The same names as in every example: PURPLEUME_API_SECRET, HOST_PASSCODE,
// VIEWER_PASSCODE, ROOMS. Environment variables and user-secrets both land here.
builder.Services.Configure<PurpleumeOptions>(o =>
{
    var c = builder.Configuration;
    o.ApiSecret = c["PURPLEUME_API_SECRET"] ?? "";
    o.HostPasscode = c["HOST_PASSCODE"] ?? "";
    o.ViewerPasscode = c["VIEWER_PASSCODE"] ?? "";
    o.Rooms = (c["ROOMS"] ?? "lobby").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
});

builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(o =>
{
    o.Cookie.Name = "session";
    o.Cookie.HttpOnly = true;
    o.Cookie.SameSite = SameSiteMode.Lax;
    o.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
    o.ExpireTimeSpan = TimeSpan.FromHours(8);
    // An API answers 401 and 403 instead of redirecting to a login page.
    o.Events.OnRedirectToLogin = ctx => { ctx.Response.StatusCode = 401; return Task.CompletedTask; };
    o.Events.OnRedirectToAccessDenied = ctx => { ctx.Response.StatusCode = 403; return Task.CompletedTask; };
});
builder.Services.AddAuthorization(o => o.AddPolicy("RoomMember", p => p.RequireAuthenticatedUser().AddRequirements(new RoomMemberRequirement())));
builder.Services.AddSingleton<IAuthorizationHandler, RoomMemberHandler>();

// Render and Railway terminate HTTPS in a proxy that sets X-Forwarded-Proto.
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedFor | Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedProto;
    o.KnownNetworks.Clear();
    o.KnownProxies.Clear();
});

var app = builder.Build();
if (app.Configuration["TRUST_PROXY"] == "1") app.UseForwardedHeaders();
app.UseDefaultFiles();
app.UseStaticFiles();
app.UseAuthentication();
app.UseAuthorization();

var options = app.Services.GetRequiredService<IOptions<PurpleumeOptions>>().Value;
if (!options.Ready)
    app.Logger.LogWarning("Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more): /api/login and the token endpoint answer 500 until then.");

IResult NotReady() => Results.Json(new { error = "Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more) on the server" }, statusCode: 500);
IResult Error(int status, string message) => Results.Json(new { error = message }, statusCode: status);

app.MapGet("/healthz", () => Results.Text("ok"));

// Stand-in for your sign-in (ASP.NET Core Identity or your identity provider):
// a passcode per role.
app.MapPost("/api/login", async (HttpContext http, LoginRequest body) =>
{
    if (!options.Ready) return NotReady();
    var name = (body.Name ?? "").Trim();
    if (name.Length is 0 or > 40 || name.Any(char.IsControl)) return Error(400, "name: 1 to 40 characters");
    string? role = null;
    if (Same(body.Passcode, options.HostPasscode)) role = "host";
    else if (options.ViewerPasscode.Length > 0 && Same(body.Passcode, options.ViewerPasscode)) role = "viewer";
    if (role is null) return Error(401, "wrong passcode");
    // The identity is made here once and kept in the cookie, so every token
    // of this sign-in, and every reconnect, is the same participant.
    var identity = "user-" + Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant();
    var principal = new ClaimsPrincipal(new ClaimsIdentity(
        [new Claim(ClaimTypes.NameIdentifier, identity), new Claim(ClaimTypes.Name, name), new Claim(ClaimTypes.Role, role)],
        CookieAuthenticationDefaults.AuthenticationScheme));
    await http.SignInAsync(principal);
    return Results.Ok(new { identity, name, role, rooms = options.Rooms });
});

app.MapPost("/api/logout", async (HttpContext http) =>
{
    await http.SignOutAsync();
    return Results.NoContent();
});

app.MapPost("/api/rooms/{room}/token", (HttpContext http, string room) =>
{
    if (!options.Ready) return NotReady();
    if (!PurpleumeToken.ValidRoom(room)) return Error(400, "room: 1 to 128 characters of A-Z a-z 0-9 _ . : -");
    var token = RoomTokens.MintFor(http.User, room, options.ApiSecret);
    http.Response.Headers.CacheControl = "no-store";
    app.Logger.LogInformation("token {Identity} {Role} {Room}", http.User.FindFirstValue(ClaimTypes.NameIdentifier), http.User.FindFirstValue(ClaimTypes.Role), room);
    return Results.Ok(new { token, room, identity = http.User.FindFirstValue(ClaimTypes.NameIdentifier), role = http.User.FindFirstValue(ClaimTypes.Role) });
}).RequireAuthorization("RoomMember");

app.Run();

// Compares in constant time; hashing first makes both sides the same length.
static bool Same(string? given, string want) =>
    want.Length > 0 && CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(given ?? "")), SHA256.HashData(Encoding.UTF8.GetBytes(want)));

record LoginRequest(string? Name, string? Passcode);

/// <summary>The user may enter the room named in the route.</summary>
sealed class RoomMemberRequirement : IAuthorizationRequirement;

sealed class RoomMemberHandler(IOptions<PurpleumeOptions> options) : AuthorizationHandler<RoomMemberRequirement>
{
    protected override Task HandleRequirementAsync(AuthorizationHandlerContext context, RoomMemberRequirement requirement)
    {
        if (context.Resource is HttpContext http && http.GetRouteValue("room") is string room && RoomTokens.MayEnter(context.User, room, options.Value))
            context.Succeed(requirement);
        return Task.CompletedTask;
    }
}

/// <summary>For WebApplicationFactory in the tests.</summary>
public partial class Program;
