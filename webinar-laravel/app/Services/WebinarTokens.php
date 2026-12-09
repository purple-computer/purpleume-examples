<?php

namespace App\Services;

use Purpleume\AccessToken;
use Purpleume\Grants;

/** Tokens for the webinar room by role, signed locally without a request to purpleUMe. */
class WebinarTokens
{
    public function __construct(private AccessToken $tokens, private string $room)
    {
    }

    public function mint(array $person): string
    {
        return $this->tokens->mint(
            room: $this->room,
            identity: $person['identity'],
            name: $person['name'],
            ttl: 600, // seconds to join; the SDK asks again through getToken when it reconnects
            // Written out: a token without grants allows everything. Attendees
            // watch and listen; the message grant lets them send questions.
            grants: $person['role'] === 'presenter'
                ? new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: true)
                : new Grants(publish: false, subscribe: true, sources: [], message: true),
        );
    }
}
