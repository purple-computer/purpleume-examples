<?php

namespace App\Services;

use App\Support\Users;
use Purpleume\AccessToken;
use Purpleume\Grants;

/** Connection tokens, signed locally without a request to purpleUMe. */
class CallTokens
{
    public function __construct(private AccessToken $tokens)
    {
    }

    // purpleume:excerpt start
    /**
     * A token for the room of one call, or null when this user may not join it:
     * only the two people in the call get one, and only once it was answered.
     * The room and the identity come from the server, never from the browser.
     */
    public function forCall(Call $call, string $user): ?string
    {
        if (! $call->has($user) || $call->state !== Call::ACTIVE) {
            return null;
        }

        return $this->tokens->mint(
            room: $call->id,
            identity: $user,
            name: Users::name($user),
            ttl: 600, // seconds to join; people already in the call stay connected
            // Written out: a token without grants allows everything.
            grants: new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false),
            // Moderate this participant's video, whatever the project's default is.
            moderation: true,
        );
    }
    // purpleume:excerpt end
}
