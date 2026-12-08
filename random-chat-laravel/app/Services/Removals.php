<?php

namespace App\Services;

use Purpleume\Exception\ApiException;
use Purpleume\PurpleumeClient;

/** Takes someone out of the call and out of matching: after a report, or when moderation flags them. */
class Removals
{
    public function __construct(
        private Matchmaker $matchmaker,
        private PurpleumeClient $purpleume,
    ) {
    }

    public function removeAndBan(string $room, string $identity, string $ip): void
    {
        // Out of matching for a day, with their IP address when it is known.
        // This comes first, so that they stay out even if the request below fails.
        $this->matchmaker->ban($identity, $ip);

        try {
            // Out of the room now, and kept out of it until their token expires.
            $this->purpleume->participants->remove($room, $identity, ban: true);
        } catch (ApiException $e) {
            // not_found: they had already left.
            if ($e->errorCode !== 'not_found') {
                throw $e;
            }
        }
    }
}
