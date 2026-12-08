<?php

declare(strict_types=1);

namespace RestPhp;

/**
 * Blocks an address for a minute after 10 wrong passcodes. The count is kept
 * in a small file per address, because every PHP request starts with nothing
 * in memory. With several servers, keep it in Redis or your database instead.
 */
final class Lockout
{
    public const MAX_FAILURES = 10;
    public const WINDOW_SECONDS = 60;

    /** @param \Closure(): int|null $clock for tests */
    public function __construct(private readonly string $dir, private readonly ?\Closure $clock = null)
    {
    }

    public function blocked(string $ip): bool
    {
        return \count($this->recent($ip)) >= self::MAX_FAILURES;
    }

    public function fail(string $ip): void
    {
        $times = $this->recent($ip);
        $times[] = $this->now();
        file_put_contents($this->file($ip), json_encode($times), LOCK_EX);
    }

    /** @return list<int> */
    private function recent(string $ip): array
    {
        $raw = @file_get_contents($this->file($ip));
        $times = \is_string($raw) ? json_decode($raw, true) : [];
        $cutoff = $this->now() - self::WINDOW_SECONDS;

        return array_values(array_filter(\is_array($times) ? $times : [], static fn ($t) => \is_int($t) && $t > $cutoff));
    }

    private function file(string $ip): string
    {
        return $this->dir . '/rest-php-lockout-' . hash('sha256', $ip) . '.json';
    }

    private function now(): int
    {
        return $this->clock !== null ? ($this->clock)() : time();
    }
}
