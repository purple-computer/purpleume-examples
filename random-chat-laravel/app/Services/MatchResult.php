<?php

namespace App\Services;

/** What one call of Matchmaker::match() came to. */
final readonly class MatchResult
{
    private function __construct(
        public string $status,
        public ?string $room = null,
        public ?string $peer = null,
    ) {
    }

    public static function waiting(): self
    {
        return new self('waiting');
    }

    public static function banned(): self
    {
        return new self('banned');
    }

    public static function matched(string $room, string $peer): self
    {
        return new self('matched', $room, $peer);
    }

    public function isMatched(): bool
    {
        return $this->status === 'matched';
    }
}
