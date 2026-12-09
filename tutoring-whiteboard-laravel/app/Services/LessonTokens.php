<?php

namespace App\Services;

use Purpleume\AccessToken;
use Purpleume\Grants;

/** Connection tokens for a lesson's room, signed locally without a request to purpleUMe. */
class LessonTokens
{
    public function __construct(private AccessToken $tokens)
    {
    }

    // purpleume:excerpt start
    /**
     * The token of the tutor or the student. The room, the role and the
     * identity come from the server; the page never names them.
     */
    public function mint(array $lesson, string $role, string $identity, string $name): string
    {
        return $this->tokens->mint(
            room: $lesson['room'],
            identity: $identity, // "tutor-..." or "student-...", the same on every reconnect
            name: $name,
            metadata: json_encode(['role' => $role]),
            ttl: 600, // seconds to join; people already in the lesson stay connected
            // Written out: a token without grants allows everything. Both
            // sides draw on the board, so both may send room messages.
            grants: new Grants(
                publish: true,
                subscribe: true,
                sources: ['camera', 'microphone'],
                message: true,
            ),
        );
    }
    // purpleume:excerpt end
}
