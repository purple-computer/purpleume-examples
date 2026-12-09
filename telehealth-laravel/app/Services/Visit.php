<?php

namespace App\Services;

/**
 * One visit, as kept in the cache (an array there: the cache unserializes no
 * classes). Times are milliseconds since 1970.
 *
 * state: scheduled (the patient is not here), waiting (in the waiting room),
 * admitted (the clinician let them in), finished (End visit; the link is dead).
 */
final readonly class Visit
{
    public function __construct(
        public string $id,
        public string $room,
        public string $patientName,
        public string $state,
        public int $createdAt,
        /** The patient session that may use the visit: the one from the newest opening of the link. */
        public ?string $patientSession = null,
        /** When the waiting page last asked; the patient leaves the waiting room when it stops asking. */
        public ?int $seenAt = null,
        /** From the room.started and room.finished webhooks, when they are set up. */
        public ?int $startedAt = null,
        public ?int $finishedAt = null,
    ) {
    }

    public static function fromArray(array $a): self
    {
        return new self(...$a);
    }

    public function toArray(): array
    {
        return get_object_vars($this);
    }

    public function with(mixed ...$changes): self
    {
        return new self(...array_merge($this->toArray(), $changes));
    }

    /** What the clinic's lobby shows. */
    public function forClinic(): array
    {
        return [
            'id' => $this->id,
            'patientName' => $this->patientName,
            'state' => $this->state,
            'startedAt' => $this->startedAt,
            'finishedAt' => $this->finishedAt,
        ];
    }
}
