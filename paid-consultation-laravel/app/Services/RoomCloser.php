<?php

namespace App\Services;

use Illuminate\Support\Facades\Log;
use Purpleume\Exception\ApiException;
use Purpleume\PurpleumeClient;

/**
 * Closes the room of every paid booking whose time is over: purpleUMe
 * disconnects whoever is still in it. Their tokens have expired by then and
 * the token route refuses new ones, so nobody can join again. The scheduler
 * runs it every 30 seconds (routes/console.php).
 */
class RoomCloser
{
    public function __construct(
        private Bookings $bookings,
        private PurpleumeClient $purpleume,
    ) {
    }

    /** Returns how many rooms were closed. */
    public function closeEnded(int $now): int
    {
        $closed = 0;
        foreach ($this->bookings->dueToClose($now) as $booking) {
            try {
                $this->purpleume->rooms->close($booking['room']);
            } catch (ApiException $e) {
                // not_found: nobody is in the room. Anything else is tried again next time.
                if ($e->errorCode !== 'not_found') {
                    Log::error('closing a room failed', ['room' => $booking['room'], 'error' => $e->getMessage()]);

                    continue;
                }
            }
            $this->bookings->markClosed($booking['id']);
            Log::info('room closed', ['booking' => $booking['id'], 'room' => $booking['room']]);
            $closed++;
        }

        return $closed;
    }
}
