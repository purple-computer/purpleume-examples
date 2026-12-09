// Closes the room of every interview whose slot ended more than the grace
// period ago, so nobody stays on after the interview. Runs once a minute.
// The token route already refuses the links by then.
namespace InterviewRooms;

public sealed class RoomCloser(InterviewStore interviews, IServiceScopeFactory scopes, TimeProvider clock, ILogger<RoomCloser> log) : BackgroundService
{
    public static readonly TimeSpan Every = TimeSpan.FromMinutes(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Every, clock);
        do
        {
            await CloseEndedAsync(stoppingToken);
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    /// <summary>One pass; public for the tests.</summary>
    public async Task CloseEndedAsync(CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        foreach (var interview in interviews.Open.Where(i => now > i.EndsAt + Endpoints.Grace).ToList())
        {
            try
            {
                using var scope = scopes.CreateScope();
                var api = scope.ServiceProvider.GetRequiredService<PurpleumeClient>();
                var wasOpen = await api.CloseRoomAsync(interview.Room, ct);
                log.LogInformation("{Room}: {What}", interview.Room, wasOpen ? "closed" : "was not open");
                interviews.MarkClosed(interview.Id);
            }
            catch (Exception ex) when (ex is HttpRequestException or PurpleumeApiException or TaskCanceledException && !ct.IsCancellationRequested)
            {
                // Not marked closed: the next pass tries again.
                log.LogWarning("{Room}: could not close it: {Error}", interview.Room, ex.Message);
            }
        }
    }
}
