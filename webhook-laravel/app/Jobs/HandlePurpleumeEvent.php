<?php

namespace App\Jobs;

use App\Models\Attendance;
use App\Models\RoomSession;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;

/**
 * The work of one event, run by the queue worker after the delivery was
 * answered. Put your own work here. It must give the same result when it runs
 * twice (a worker can stop half-way and the job runs again), so every write
 * is an updateOrCreate keyed by a session id.
 */
class HandlePurpleumeEvent implements ShouldQueue
{
    use Queueable;

    /** Tries before the job goes to failed_jobs (php artisan queue:retry all). */
    public int $tries = 5;

    /** Seconds between the tries. */
    public array $backoff = [10, 60, 300];

    /** @param array<string, mixed> $event the whole event */
    public function __construct(public array $event)
    {
    }

    public function handle(): void
    {
        $type = $this->event['type'];
        $data = is_array($this->event['data'] ?? null) ? $this->event['data'] : [];
        $at = Carbon::createFromTimestamp($this->event['created'] ?? time());
        $room = $data['room'] ?? [];
        $participant = $data['participant'] ?? [];

        switch ($type) {
            case 'room.started':
                RoomSession::updateOrCreate(['room_sid' => $room['sid']], ['room_name' => $room['name'], 'started_at' => $at]);
                break;
            case 'room.finished':
                RoomSession::updateOrCreate(['room_sid' => $room['sid']], [
                    'room_name' => $room['name'],
                    'finished_at' => $at,
                    'participant_minutes' => $data['usage']['participantMinutes'] ?? null,
                ]);
                break;
            case 'participant.joined':
                // Deliveries are not ordered: participant.left can be handled
                // first. Each event sets only its own columns of the row, so
                // it ends the same in either order.
                Attendance::updateOrCreate(['participant_sid' => $participant['sid']], [
                    'room_sid' => $room['sid'],
                    'room_name' => $room['name'],
                    'identity' => $participant['identity'],
                    'name' => $participant['name'] ?? null,
                    'joined_at' => $at,
                ]);
                break;
            case 'participant.left':
                Attendance::updateOrCreate(['participant_sid' => $participant['sid']], [
                    'room_sid' => $room['sid'],
                    'room_name' => $room['name'],
                    'identity' => $participant['identity'],
                    'left_at' => $at,
                    'leave_reason' => $data['reason'] ?? null,
                    'duration_seconds' => $data['durationSeconds'] ?? null,
                ]);
                break;
            case 'moderation.flagged':
                // Tell the staff who review flags here, for example with a
                // Laravel notification by mail or Slack.
                Log::warning('moderation.flagged', [
                    'room' => $room['name'] ?? null,
                    'identity' => $participant['identity'] ?? null,
                    'category' => $data['category'] ?? null,
                    'action' => $data['action'] ?? null,
                ]);
                break;
            default:
                // webhook.test, track.*, usage.free_tier_threshold and types
                // added later stay in webhook_events.
                break;
        }
        Log::info("handled {$this->event['id']} {$type}");
    }
}
