<?php

namespace App\Services;

/**
 * One fan's ticket. The id is public (it is in the fan's identity); the code
 * is secret (it is what the fan opens as a link). Kept in Laravel's cache.
 */
final class Ticket
{
    /** @param 'unused'|'queued'|'called'|'live'|'used' $status */
    public function __construct(
        public readonly string $id,
        public readonly string $code,
        public readonly int $turnSeconds,
        public readonly string $status = 'unused',
        public readonly string $name = '',
        public readonly int $queuedAt = 0,
        public readonly int $calledAt = 0,
        public readonly int $endsAt = 0,
    ) {
    }

    /** The identity of this fan in the room. */
    public function identity(): string
    {
        return "fan-{$this->id}";
    }

    /** A copy with some fields changed. */
    public function with(mixed ...$changes): self
    {
        return new self(...array_merge(get_object_vars($this), $changes));
    }

    /** @return array<string, mixed> */
    public function toArray(): array
    {
        return get_object_vars($this);
    }

    /** @param array<string, mixed> $values */
    public static function fromArray(array $values): self
    {
        return new self(...$values);
    }
}
