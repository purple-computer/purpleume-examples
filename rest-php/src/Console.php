<?php

declare(strict_types=1);

namespace RestPhp;

use Purpleume\AccessToken;
use Purpleume\Grants;
use Purpleume\PurpleumeClient;

/**
 * What the console does with purpleUMe: one PHP SDK call per action. The pages
 * in App call these after checking the operator's session and CSRF token.
 */
final class Console
{
    /** How long a token minted here can be used to join, in seconds. */
    public const TOKEN_TTL = 600;

    public function __construct(
        private readonly PurpleumeClient $client,
        private readonly AccessToken $tokens,
    ) {
    }

    // purpleume:excerpt start
    /**
     * The rooms open now. A room exists only while someone is in it.
     *
     * @return list<array<string, mixed>>
     */
    public function rooms(): array
    {
        // listAll fetches the pages one after another.
        return iterator_to_array($this->client->rooms->listAll(), false);
    }

    /**
     * One open room and its participants. Throws an ApiException with the
     * code not_found when nobody is in the room.
     *
     * @return array{room: array<string, mixed>, participants: list<array<string, mixed>>}
     */
    public function room(string $name): array
    {
        $room = $this->client->rooms->get($name);
        $participants = iterator_to_array($this->client->participants->listAll($name), false);

        return ['room' => $room, 'participants' => $participants];
    }

    /** Disconnects everyone. Joining again with a valid token starts the room anew. */
    public function close(string $room): void
    {
        $this->client->rooms->close($room);
    }

    /**
     * Disconnects a participant. With $ban, the identity cannot rejoin this
     * room until its current tokens expire.
     */
    public function remove(string $room, string $identity, bool $ban): void
    {
        $this->client->participants->remove($room, $identity, ban: $ban);
    }
    // purpleume:excerpt end

    /**
     * Stops (or resumes) forwarding a participant's microphone. A mute from the
     * server holds for this identity and source until the room closes, even if
     * they publish again or rejoin; only the server can lift it.
     */
    public function muteMicrophone(string $room, string $identity, bool $muted): void
    {
        $this->client->participants->mute($room, $identity, ['muted' => $muted, 'sources' => ['microphone']]);
    }

    /**
     * Sends an announcement to everyone in the room whose app connected with
     * messages on. It arrives without a sender and is not stored.
     */
    public function announce(string $room, string $payload): void
    {
        $this->client->rooms->sendMessage($room, ['payload' => $payload, 'topic' => 'announcements']);
    }

    /**
     * Signs a token locally, without a call to purpleUMe, for an operator who
     * wants to look into a room: watch and listen only, unless $publish.
     */
    public function token(string $room, string $identity, bool $publish): string
    {
        return $this->tokens->mint(
            room: $room,
            identity: $identity,
            ttl: self::TOKEN_TTL,
            grants: new Grants(
                publish: $publish,
                subscribe: true,
                sources: $publish ? ['camera', 'microphone'] : null,
                message: false,
            ),
        );
    }
}
