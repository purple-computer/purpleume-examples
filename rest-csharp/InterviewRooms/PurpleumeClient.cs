// A typed HttpClient for the purpleUMe REST API calls this app makes. There is
// no purpleUMe SDK for .NET; these are plain HTTPS requests with the API key
// secret as a Bearer token. https://purpleume.com/docs/api/
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace InterviewRooms;

/// <summary>Configuration of the client, bound from the environment.</summary>
public sealed class PurpleumeOptions
{
    /// <summary>The API key secret, pum_sk_... (environment variable PURPLEUME_API_SECRET).</summary>
    public string ApiSecret { get; set; } = "";
    public Uri BaseAddress { get; set; } = new("https://api.purpleume.com/");
}

/// <summary>What a participant may do (the token's grants). Left-out fields are allowed.</summary>
public sealed record Grants(bool Publish, bool Subscribe, IReadOnlyList<string>? Sources, bool Message);

public sealed record TokenRequest(string Room, string Identity, string? Name, int Ttl, Grants Grants);

public sealed record TokenResponse(string Token, DateTimeOffset ExpiresAt, string Region);

public sealed record Track(string Sid, string Kind, string Source, bool Muted);

public sealed record Participant(string Sid, string Identity, string? Name, DateTimeOffset JoinedAt, IReadOnlyList<Track> Tracks);

internal sealed record Page<T>(IReadOnlyList<T> Data, string? NextCursor);

/// <summary>An error answer of the API, with its stable code (unauthorized, not_found, ...).</summary>
public sealed class PurpleumeApiException(HttpStatusCode status, string code, string message, string? requestId)
    : Exception($"{(int)status} {code}: {message}")
{
    public HttpStatusCode Status { get; } = status;
    public string Code { get; } = code;
    public string? RequestId { get; } = requestId;
}

public sealed class PurpleumeClient(HttpClient http)
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    // purpleume:excerpt start
    /// <summary>POST /v1/tokens: a connection token for one identity in one room.</summary>
    public async Task<TokenResponse> CreateTokenAsync(TokenRequest request, CancellationToken ct = default)
    {
        using var res = await http.PostAsJsonAsync("v1/tokens", request, Json, ct);
        await ThrowIfErrorAsync(res, ct);
        return (await res.Content.ReadFromJsonAsync<TokenResponse>(Json, ct))!;
    }

    /// <summary>GET /v1/rooms/{room}/participants, every page. Empty when the room is not open.</summary>
    public async Task<List<Participant>> ListParticipantsAsync(string room, CancellationToken ct = default)
    {
        var all = new List<Participant>();
        string? cursor = null;
        do
        {
            var path = $"v1/rooms/{Uri.EscapeDataString(room)}/participants" + (cursor is null ? "" : $"?cursor={Uri.EscapeDataString(cursor)}");
            using var res = await http.GetAsync(path, ct);
            if (res.StatusCode == HttpStatusCode.NotFound) return all; // nobody has joined, or the room has ended
            await ThrowIfErrorAsync(res, ct);
            var page = (await res.Content.ReadFromJsonAsync<Page<Participant>>(Json, ct))!;
            all.AddRange(page.Data);
            cursor = page.NextCursor;
        } while (cursor is not null);
        return all;
    }

    /// <summary>DELETE /v1/rooms/{room}/participants/{identity}, with ?ban=true to keep them out. false when not in the room.</summary>
    public Task<bool> RemoveParticipantAsync(string room, string identity, bool ban, CancellationToken ct = default) =>
        DeleteAsync($"v1/rooms/{Uri.EscapeDataString(room)}/participants/{Uri.EscapeDataString(identity)}" + (ban ? "?ban=true" : ""), ct);

    /// <summary>DELETE /v1/rooms/{room}: disconnects everybody. false when the room was not open.</summary>
    public Task<bool> CloseRoomAsync(string room, CancellationToken ct = default) =>
        DeleteAsync($"v1/rooms/{Uri.EscapeDataString(room)}", ct);
    // purpleume:excerpt end

    private async Task<bool> DeleteAsync(string path, CancellationToken ct)
    {
        using var res = await http.DeleteAsync(path, ct);
        if (res.StatusCode == HttpStatusCode.NotFound) return false;
        await ThrowIfErrorAsync(res, ct);
        return true;
    }

    private static async Task ThrowIfErrorAsync(HttpResponseMessage res, CancellationToken ct)
    {
        if (res.IsSuccessStatusCode) return;
        string code = "http_" + (int)res.StatusCode, message = res.ReasonPhrase ?? "", requestId = res.Headers.TryGetValues("X-Request-Id", out var ids) ? ids.First() : "";
        try
        {
            // {"error": {"code": "...", "message": "...", "requestId": "..."}}
            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
            var error = doc.RootElement.GetProperty("error");
            code = error.GetProperty("code").GetString() ?? code;
            message = error.TryGetProperty("message", out var m) ? m.GetString() ?? message : message;
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException)
        {
            // Not the API's error shape (a proxy in between): keep the status.
        }
        throw new PurpleumeApiException(res.StatusCode, code, message, requestId);
    }
}
