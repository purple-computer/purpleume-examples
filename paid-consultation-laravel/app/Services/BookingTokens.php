<?php

namespace App\Services;

use Purpleume\AccessToken;
use Purpleume\Grants;

/** Connection tokens for a booking, signed locally without a request to purpleUMe. */
class BookingTokens
{
    public function __construct(private AccessToken $tokens)
    {
    }

    // purpleume:excerpt start
    /**
     * A token for the booking's room, or why not. Only for a paid booking,
     * only from five minutes before the start, and never valid past the end.
     * The page passes the token route as getToken, so a reconnect asks again
     * and is checked again.
     *
     * @param  'consultant'|'client'  $role
     * @return array{token: string}|array{status: int, error: string}
     */
    public function forBooking(array $booking, string $role, int $now): array
    {
        $decision = Rules::tokenDecision($booking, $now);
        if (! $decision['ok']) {
            return ['status' => $decision['status'], 'error' => $decision['error']];
        }

        return ['token' => $this->tokens->mint(
            room: $booking['room'], // a new room for each booking, made by the server
            identity: $role, // two people per room: "consultant" and "client"
            name: $role === 'client' ? $booking['clientName'] : 'Consultant',
            ttl: $decision['ttl'], // ten minutes, and never past the end of the slot
            // Written out: a token without grants allows everything.
            grants: new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone']),
            // Moderate this participant's video, whatever the project's default is.
            moderation: true,
        )];
    }
    // purpleume:excerpt end
}
