<?php

declare(strict_types=1);

namespace App;

/**
 * Who was removed from which room, and until when the token route refuses
 * them. One JSON file, locked while it is read and written.
 *
 * A file is enough for one server. With several instances, or on a host
 * whose disk is wiped on deploy, keep these rows in your database instead
 * (room, identity, until, removed by, reason).
 */
final class Removals
{
    public function __construct(private readonly string $file)
    {
    }

    public function add(string $room, string $identity, int $until): void
    {
        $this->update(static function (array $rows) use ($room, $identity, $until): array {
            $rows["{$room}|{$identity}"] = $until;

            return $rows;
        });
    }

    public function delete(string $room, string $identity): void
    {
        $this->update(static function (array $rows) use ($room, $identity): array {
            unset($rows["{$room}|{$identity}"]);

            return $rows;
        });
    }

    /** The time until which this identity is kept out of this room, or null. */
    public function until(string $room, string $identity, ?int $now = null): ?int
    {
        $now ??= time();
        $until = $this->update(static fn (array $rows): array => $rows)["{$room}|{$identity}"] ?? null;

        return \is_int($until) && $until > $now ? $until : null;
    }

    /**
     * Reads the rows, drops the expired ones, lets $change edit them and
     * writes them back, all under one lock.
     *
     * @param \Closure(array<string, int>): array<string, int> $change
     *
     * @return array<string, int>
     */
    private function update(\Closure $change): array
    {
        $handle = fopen($this->file, 'c+');
        if ($handle === false) {
            throw new \RuntimeException("Cannot open {$this->file}");
        }
        try {
            flock($handle, LOCK_EX);
            $rows = json_decode((string) stream_get_contents($handle), true);
            $now = time();
            $rows = array_filter(\is_array($rows) ? $rows : [], static fn ($until): bool => \is_int($until) && $until > $now);
            $rows = $change($rows);
            ftruncate($handle, 0);
            rewind($handle);
            fwrite($handle, json_encode($rows, JSON_UNESCAPED_SLASHES | JSON_FORCE_OBJECT));

            return $rows;
        } finally {
            flock($handle, LOCK_UN);
            fclose($handle);
        }
    }
}
