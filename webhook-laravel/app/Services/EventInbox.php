<?php

namespace App\Services;

use App\Jobs\HandlePurpleumeEvent;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Takes a verified event from the webhook or from the catch-up: records its
 * id once and queues its work.
 */
class EventInbox
{
    /**
     * @param array<string, mixed> $payload the whole event, as delivered or as listed by GET /v1/events
     *
     * @return bool false when the event id was recorded before
     */
    public function accept(array $payload, string $via): bool
    {
        $id = (string) $payload['id'];
        $type = (string) $payload['type'];

        $accepted = DB::transaction(function () use ($payload, $id, $type, $via) {
            // The primary key on the id drops repeats: retries and resends
            // keep the id. insertOrIgnore returns 0 for a repeat.
            $inserted = DB::table('webhook_events')->insertOrIgnore([
                'id' => $id,
                'type' => $type,
                'created' => is_int($payload['created'] ?? null) ? $payload['created'] : null,
                'via' => $via,
                'payload' => json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                'received_at' => now(),
            ]);
            if ($inserted === 0) {
                return false;
            }
            // With the database queue, the job is written in this same
            // transaction: the id is recorded if and only if the work is queued.
            HandlePurpleumeEvent::dispatch($payload);

            return true;
        });

        Log::info($accepted ? "accepted {$id} {$type} ({$via})" : "duplicate {$id}, skipped");

        return $accepted;
    }
}
