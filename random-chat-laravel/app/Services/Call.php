<?php

namespace App\Services;

/** The call a visitor is in, as the server set it up. */
final readonly class Call
{
    public function __construct(
        public string $room,
        public string $peer,
        /** The peer's IP address, to ban it with them. Empty when unknown. */
        public string $peerIp,
        /** This visitor's own IP address. Empty when unknown. */
        public string $ip,
    ) {
    }
}
