<?php

namespace App\Services;

use App\Support\Users;

/** One call between two people. Its id is also the name of its room: a new one for every call. */
class Call
{
    public const RINGING = 'ringing';
    public const ACTIVE = 'active';
    public const ENDED = 'ended';

    /**
     * @param  string  $state  ringing, active or ended
     * @param  string|null  $reason  why it ended: canceled, declined, missed, hung_up, lost, reported or moderation
     * @param  int  $created  milliseconds since the epoch, like the two "seen" times
     */
    public function __construct(
        public string $id,
        public string $caller,
        public string $callee,
        public string $state,
        public int $created,
        public int $callerSeen,
        public int $calleeSeen = 0,
        public ?string $reason = null,
        public ?string $endedBy = null,
    ) {
    }

    /** @param array<string, mixed> $a */
    public static function fromArray(array $a): self
    {
        return new self(...$a);
    }

    /** As stored in the cache: plain values, no PHP objects to unserialize. */
    public function toArray(): array
    {
        return get_object_vars($this);
    }

    /** The other person in the call, or null when $user is not in it. */
    public function peerOf(string $user): ?string
    {
        return match ($user) {
            $this->caller => $this->callee,
            $this->callee => $this->caller,
            default => null,
        };
    }

    public function has(string $user): bool
    {
        return $this->peerOf($user) !== null;
    }

    /**
     * Whether a call that rings or is active should end now, and why: nobody
     * answered, or one of the two stopped asking (closed the page). The store
     * calls this whenever it reads a call, so no timer is needed.
     */
    public function expiry(int $now): ?string
    {
        if ($this->state === self::ENDED) {
            return null;
        }
        if ($this->state === self::RINGING) {
            if ($now - $this->created > Calls::RING_SECONDS * 1000) {
                return 'missed';
            }

            return $now - $this->callerSeen > Calls::GONE_SECONDS * 1000 ? 'canceled' : null;
        }
        $gone = Calls::GONE_SECONDS * 1000;

        return $now - $this->callerSeen > $gone || $now - $this->calleeSeen > $gone ? 'lost' : null;
    }

    /** What the page needs to know about the call, from one user's side. */
    public function viewFor(string $user): array
    {
        $peer = (string) $this->peerOf($user);

        return [
            'id' => $this->id,
            'state' => $this->state,
            'reason' => $this->reason,
            'direction' => $this->caller === $user ? 'outgoing' : 'incoming',
            'peer' => ['id' => $peer, 'name' => Users::name($peer)],
            'endedByMe' => $this->endedBy === $user,
        ];
    }
}
