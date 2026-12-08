// What this receiver does with each event type. It runs in EventWorker, after
// the delivery has been answered, so it may take longer than the 10 seconds
// purpleUMe waits for an answer. Put your own work here.
using System.Text.Json;

namespace WebhookReceiver;

public sealed class WebhookActions(ILogger<WebhookActions> log, IServiceProvider services)
{
    public async Task HandleAsync(StoredEvent stored, CancellationToken ct)
    {
        using var doc = JsonDocument.Parse(stored.Body);
        var data = doc.RootElement.TryGetProperty("data", out var d) && d.ValueKind == JsonValueKind.Object ? d : default;
        string? Str(params string[] path)
        {
            var e = data;
            foreach (var p in path)
            {
                if (e.ValueKind != JsonValueKind.Object || !e.TryGetProperty(p, out e)) return null;
            }
            return e.ValueKind == JsonValueKind.String ? e.GetString() : e.ValueKind == JsonValueKind.Number ? e.GetRawText() : null;
        }

        switch (stored.Type)
        {
            case "webhook.test":
                log.LogInformation("{Id} webhook.test: {Message}", stored.Id, Str("message"));
                break;
            case "room.started":
                log.LogInformation("{Id} room.started {Room}", stored.Id, Str("room", "name"));
                break;
            case "room.finished":
                log.LogInformation("{Id} room.finished {Room}, {Minutes} participant minutes", stored.Id, Str("room", "name"), Str("usage", "participantMinutes"));
                break;
            case "participant.joined":
                log.LogInformation("{Id} participant.joined {Room} {Identity}", stored.Id, Str("room", "name"), Str("participant", "identity"));
                break;
            case "participant.left":
                log.LogInformation("{Id} participant.left {Room} {Identity} ({Reason})", stored.Id, Str("room", "name"), Str("participant", "identity"), Str("reason"));
                break;
            case "moderation.flagged":
                await OnFlaggedAsync(stored.Id, Str("room", "name"), Str("participant", "identity"), Str("category"), Str("action"), ct);
                break;
            case "usage.free_tier_threshold":
                // For example, e-mail the account owner here.
                log.LogWarning("{Id} usage: {Percent}% of {Meter} used (${Used} of ${Allowance})", stored.Id, Str("percent"), Str("meter"), Str("usedUsd"), Str("allowanceUsd"));
                break;
            default:
                // New event types can appear at any time: accept them and store or ignore them.
                log.LogInformation("{Id} {Type}", stored.Id, stored.Type);
                break;
        }
    }

    // This sample's rule: whoever moderation flags leaves the room and cannot
    // rejoin it. Change it to suit your service, for example only for the
    // `block` action, or tell a host instead.
    private async Task OnFlaggedAsync(string id, string? room, string? identity, string? category, string? action, CancellationToken ct)
    {
        log.LogWarning("{Id} moderation.flagged {Room} {Identity}: {Category}, {Action}", id, room, identity, category, action);
        if (string.IsNullOrEmpty(room) || string.IsNullOrEmpty(identity)) return;
        var api = services.GetService<PurpleumeApi>();
        if (api == null)
        {
            log.LogWarning("Set PURPLEUME_API_SECRET to remove flagged participants");
            return;
        }
        await api.RemoveParticipantAsync(room, identity, ban: true, ct);
        log.LogInformation("{Id} removed and banned {Identity} from {Room}", id, identity, room);
    }
}
