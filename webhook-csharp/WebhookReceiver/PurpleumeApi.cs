// The one REST call this receiver makes, with a typed HttpClient and the API
// key secret as a Bearer token: remove a participant, with or without a ban.
// https://purpleume.com/docs/api/
using System.Net;

namespace WebhookReceiver;

public sealed class PurpleumeApi(HttpClient http, ILogger<PurpleumeApi> log)
{
    public static readonly Uri BaseAddress = new("https://api.purpleume.com/");

    /// <summary>
    /// DELETE /v1/rooms/{room}/participants/{identity}?ban=true. With the ban,
    /// the identity cannot join that room again until its current tokens expire.
    /// </summary>
    public async Task RemoveParticipantAsync(string room, string identity, bool ban, CancellationToken ct)
    {
        var path = $"v1/rooms/{Uri.EscapeDataString(room)}/participants/{Uri.EscapeDataString(identity)}";
        if (ban) path += "?ban=true";
        using var res = await http.DeleteAsync(path, ct);
        if (res.StatusCode == HttpStatusCode.NotFound)
        {
            // The room has ended or the participant has already left.
            log.LogInformation("{Identity} is no longer in {Room}", identity, room);
            return;
        }
        if (!res.IsSuccessStatusCode)
        {
            var body = await res.Content.ReadAsStringAsync(ct);
            throw new HttpRequestException($"DELETE {path} answered {(int)res.StatusCode}: {body}", null, res.StatusCode);
        }
    }
}
