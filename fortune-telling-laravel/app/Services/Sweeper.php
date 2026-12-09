<?php

namespace App\Services;

use Illuminate\Support\Facades\Log;
use Purpleume\PurpleumeClient;

use function Illuminate\Support\defer;

/**
 * Moves readings on: ends a reading when its minutes are used up, the room
 * has been empty for a while, or nobody came; then charges the minutes once
 * the last webhooks had time to arrive. Safe to run often and from several
 * places at once: each step is a change of state in the store that only one
 * caller wins.
 */
class Sweeper
{
    public function __construct(
        private Readings $readings,
        private Payments $payments,
        private PurpleumeClient $purpleume,
    ) {
    }

    /** @return list<string> what was done, for the log and the cron endpoint */
    public function sweep(int $now): array
    {
        $done = [];
        foreach ($this->readings->active() as $reading) {
            try {
                if (($note = $this->step($reading, $now)) !== null) {
                    $done[] = "{$reading['id']}:{$note}";
                }
            } catch (\Throwable $e) {
                // A network error: the next sweep tries again.
                Log::error("reading {$reading['id']}: {$e->getMessage()}");
            }
        }

        return $done;
    }

    /**
     * The lazy check: after the response is sent, move readings on, at most
     * once every 10 seconds whoever asks. The reading pages ask for the
     * status every 5 seconds during a reading, so the minutes are watched
     * while anyone is on the page. The scheduler (routes/console.php) and
     * GET /api/cron/sweep cover the time when nobody is.
     */
    public function soon(): void
    {
        defer(function () {
            if ($this->readings->every('sweep', 10)) {
                $this->sweep(now()->getTimestampMs());
            }
        });
    }

    /** Ends a reading now (a button on either page) and closes its room. */
    public function end(array $reading, string $reason, int $now): bool
    {
        if (! $this->readings->end($reading['id'], $reason, $now)) {
            return false;
        }
        Log::info('reading ended', ['reading' => $reading['id'], 'reason' => $reason]);
        $this->closeRoom($reading['room']);

        return true;
    }

    private function step(array $reading, int $now): ?string
    {
        $decision = Billing::decide($reading, $this->readings->presences($reading['id']), $now);
        if ($decision['kind'] === 'end') {
            if (! $this->readings->end($reading['id'], $decision['reason'], $now)) {
                return null;
            }
            Log::info('reading ended', ['reading' => $reading['id'], 'reason' => $decision['reason']]);
            if ($decision['closeRoom']) {
                $this->closeRoom($reading['room']);
            }

            return "ended:{$decision['reason']}";
        }
        if ($decision['kind'] === 'settle') {
            $claimed = $this->readings->claimSettle($reading['id'], $decision['minutes']);
            if ($claimed === null) {
                return null;
            }
            // A reading whose charge failed before keeps the minutes decided then.
            $minutes = $claimed['billedMinutes'];
            $amount = $minutes * $claimed['pricePerMinute'];
            try {
                $result = $this->payments->settle($claimed, $amount);
            } catch (\Throwable $e) {
                $this->readings->settleFailed($reading['id']);
                throw $e;
            }
            $this->readings->settled($reading['id'], $result, $result === 'charged' ? $amount : 0);
            Log::info('reading settled', ['reading' => $reading['id'], 'minutes' => $minutes, 'amount' => $amount, 'result' => $result]);

            return "{$result}:{$minutes}";
        }

        return null;
    }

    private function closeRoom(string $room): void
    {
        try {
            // Disconnects whoever is still in the room. A room nobody is in
            // counts as closed.
            $this->purpleume->rooms->close($room);
        } catch (\Throwable $e) {
            // To the log: the tokens of an ended reading are refused anyway.
            Log::error("closing room {$room}: {$e->getMessage()}");
        }
    }
}
