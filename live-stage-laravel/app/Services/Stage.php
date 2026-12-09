<?php

namespace App\Services;

use Purpleume\AccessToken;
use Purpleume\Exception\ApiException;
use Purpleume\Grants;
use Purpleume\PurpleumeClient;

/** The tokens of the stage, and sending a guest back, with the PHP SDK. */
class Stage
{
    /** The host's identity when they go live from the browser. */
    public const HOST_IDENTITY = 'host';

    /** The identity of a broadcast from OBS over WHIP. */
    public const STUDIO_IDENTITY = 'studio';

    /** Seconds a browser token can be used to join; people already in the room stay. */
    public const TOKEN_TTL = 600;

    /** How long OBS can connect with a WHIP token. */
    public const WHIP_HOURS = 4;

    public const WHIP_SERVER = 'https://global.rtc.purpleume.com/whip';

    public function __construct(
        private AccessToken $tokens,
        private PurpleumeClient $purpleume,
        private StageStore $store,
        public readonly string $room,
    ) {
    }

    // purpleume:excerpt start
    /**
     * A viewer's token, decided by the server from what the store says: a
     * view-only token in the audience, a token that can publish on stage.
     */
    public function viewerToken(array $viewer): string
    {
        $name = $viewer['name'] !== '' ? $viewer['name'] : 'Guest';
        if ($viewer['state'] === 'stage') {
            return $this->tokens->mint(
                room: $this->room,
                identity: $viewer['stageIdentity'], // new for each turn on stage
                name: $name,
                ttl: self::TOKEN_TTL,
                // Written out: a token without grants allows everything.
                grants: new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false),
                // Moderate this guest's video, whatever the project's default is.
                moderation: true,
            );
        }

        // Watch only: no track of any source can be published.
        return $this->tokens->mint(room: $this->room, identity: $viewer['id'], name: $name, ttl: self::TOKEN_TTL,
            grants: new Grants(publish: false, subscribe: true, sources: [], message: false));
    }
    // purpleume:excerpt end

    /**
     * Sends a guest back to the audience: the store first, so that the token
     * their page asks for next is view-only, then out of the room. With
     * ban: true the stage identity cannot join again until its token expires,
     * so the stage token the page still holds is of no use.
     */
    public function sendToAudience(string $viewer): bool
    {
        $identity = $this->store->sendBack($viewer);
        if ($identity === null) {
            return false;
        }
        try {
            $this->purpleume->participants->remove($this->room, $identity, ban: true);
        } catch (ApiException $e) {
            // not_found: they had already left the room, or never joined it.
            if ($e->errorCode !== 'not_found') {
                throw $e;
            }
        }

        return true;
    }

    /** The host's token for the browser, to go live with the camera and to see the stage. */
    public function hostToken(): string
    {
        return $this->tokens->mint(room: $this->room, identity: self::HOST_IDENTITY, name: 'Host', ttl: self::TOKEN_TTL,
            grants: new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false), moderation: true);
    }

    /**
     * The token for OBS over WHIP. It is the stream key: OBS uses it every
     * time it connects, so it lasts the whole broadcast instead of 10 minutes.
     */
    public function whipToken(): string
    {
        return $this->tokens->mint(
            room: $this->room,
            identity: self::STUDIO_IDENTITY, // one encoder at a time: a second one replaces the first
            name: 'Host',
            ttl: self::WHIP_HOURS * 3600,
            grants: new Grants(publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false),
            moderation: true,
        );
    }
}
