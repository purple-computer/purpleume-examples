<?php

namespace App\Services;

use Purpleume\AccessToken;
use Purpleume\Grants;

/** Connection tokens for a reading's room, signed locally without a request to purpleUMe. */
class ReadingTokens
{
    public function __construct(private AccessToken $tokens)
    {
    }

    /** The room and the identity come from the reading and the role, never from the browser. */
    public function mint(array $reading, string $role): string
    {
        return $this->tokens->mint(
            room: $reading['room'],
            identity: $role, // two people per room: "reader" and "client"
            name: $role === 'client' ? $reading['clientName'] : 'Reader',
            // Seconds to join; people already in the call stay connected. The
            // SDK asks for a new one (getToken) when it reconnects, and an
            // ended reading gets none.
            ttl: 300,
            // Written out: a token without grants allows everything.
            grants: new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false),
            // Moderate this participant's video, whatever the project's default is.
            moderation: true,
        );
    }
}
