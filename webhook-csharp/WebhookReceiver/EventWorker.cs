// The endpoint answers at once and leaves the work to this hosted service.
// Accepted events go through a bounded Channel in memory. The row in
// EventStore is marked handled only after WebhookActions has finished, so an
// event still in the Channel when the process stops is handled after the
// restart, from the rows not marked handled.
using System.Threading.Channels;

namespace WebhookReceiver;

public sealed class EventQueue
{
    private readonly Channel<StoredEvent> _channel = Channel.CreateBounded<StoredEvent>(
        new BoundedChannelOptions(1000) { FullMode = BoundedChannelFullMode.Wait, SingleReader = true });

    public ChannelWriter<StoredEvent> Writer => _channel.Writer;
    public ChannelReader<StoredEvent> Reader => _channel.Reader;
}

public sealed class EventWorker(EventQueue queue, EventStore store, WebhookActions actions, ILogger<EventWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Accepted before the last stop, but not handled.
        foreach (var stored in store.Unhandled())
        {
            await HandleOnceAsync(stored, stoppingToken);
        }
        await foreach (var stored in queue.Reader.ReadAllAsync(stoppingToken))
        {
            await HandleOnceAsync(stored, stoppingToken);
        }
    }

    private async Task HandleOnceAsync(StoredEvent stored, CancellationToken ct)
    {
        // An event accepted while the loop above read the old rows can come
        // twice: from the rows and from the Channel.
        if (store.IsHandled(stored.Id)) return;
        try
        {
            await actions.HandleAsync(stored, ct);
            store.MarkHandled(stored.Id);
            log.LogInformation("handled {Id} {Type}", stored.Id, stored.Type);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // Stopping: the row stays unhandled and is taken up after the restart.
        }
        catch (Exception ex)
        {
            // The delivery was already answered, so purpleUMe does not retry it.
            // The row stays unhandled and is tried again after the next restart.
            log.LogError(ex, "Could not handle {Id} {Type}", stored.Id, stored.Type);
        }
    }
}
