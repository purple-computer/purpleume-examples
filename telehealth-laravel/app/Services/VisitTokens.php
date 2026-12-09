<?php

namespace App\Services;

use Purpleume\AccessToken;
use Purpleume\Grants;

/** Connection tokens for a visit, signed locally without a request to purpleUMe. */
class VisitTokens
{
    public function __construct(private AccessToken $tokens)
    {
    }

    // purpleume:excerpt start
    /**
     * A token for the visit's room. The controllers call this only for the
     * clinician, or for the patient of an admitted visit: before the clinician
     * presses Admit, the patient has no token and cannot enter the room.
     */
    public function mint(Visit $visit, string $identity): string
    {
        return $this->tokens->mint(
            room: $visit->room, // a new room for each visit, made by the server
            identity: $identity, // "patient" or "clinician", never from the browser
            name: $identity === 'patient' ? $visit->patientName : 'Clinician',
            ttl: 600, // seconds to join; people already in the call stay connected
            // Written out: a token without grants allows everything.
            grants: new Grants(
                publish: true,
                subscribe: true,
                sources: ['camera', 'microphone'],
                message: true, // the chat beside the video
            ),
        );
    }
    // purpleume:excerpt end
}
