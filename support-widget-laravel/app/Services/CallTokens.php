<?php

namespace App\Services;

use Purpleume\AccessToken;
use Purpleume\Grants;

/** Connection tokens for one call, signed locally without a request to purpleUMe. */
class CallTokens
{
    public function __construct(private AccessToken $tokens)
    {
    }

    // purpleume:excerpt start
    /**
     * The token of one side of a call. The room and the identity come from
     * the server: the visitor's widget and the console never name them.
     */
    public function mint(array $ticket, string $identity, string $name, bool $agent): string
    {
        return $this->tokens->mint(
            room: Tickets::roomOf($ticket['id']), // a new room for each visitor
            identity: $identity, // "visitor-<ticket>" or "agent-<id>"
            name: $name,
            ttl: 600, // seconds to join; people already in the call stay connected
            // Written out: a token without grants allows everything. Only the
            // agent may share their screen.
            grants: new Grants(
                publish: true,
                subscribe: true,
                sources: $agent ? ['camera', 'microphone', 'screen'] : ['camera', 'microphone'],
                message: false,
            ),
        );
    }
    // purpleume:excerpt end
}
