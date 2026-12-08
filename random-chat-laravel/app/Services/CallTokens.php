<?php

namespace App\Services;

use Purpleume\AccessToken;
use Purpleume\Grants;

/** Connection tokens, signed locally without a request to purpleUMe. */
class CallTokens
{
    public function __construct(private AccessToken $tokens)
    {
    }

    /** A token for one match: the room and the identity come from the server. */
    public function mint(string $room, string $identity): string
    {
        return $this->tokens->mint(
            room: $room,
            identity: $identity,
            ttl: 600, // seconds to join; people already in the call stay connected
            // Written out: a token without grants allows everything.
            grants: new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true),
            // Moderate this participant's video, whatever the project's default is.
            moderation: true,
        );
    }
}
