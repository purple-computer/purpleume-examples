<?php

namespace App\Services;

use Illuminate\Contracts\Cache\Repository;

/**
 * The questions on stage and their upvotes, in Laravel's cache (Redis in
 * production), changed under one cache lock.
 *
 * Keys: wb:stage (the questions, oldest first) and wb:votes:<key> (the
 * identities that upvoted one question).
 */
class Stage
{
    public const KEEP_SECONDS = 7 * 24 * 3600;

    public const MAX_QUESTIONS = 200;

    public function __construct(private Repository $cache)
    {
    }

    /** The questions on stage, each with its upvote count: the payload of the "stage" message. */
    public function questions(): array
    {
        return array_map(fn (array $q) => $q + ['votes' => count($this->cache->get("wb:votes:{$q['key']}", []))], $this->cache->get('wb:stage', []));
    }

    /**
     * Puts a question on stage once. Returns the question and whether it was
     * new (only a new one is sent to the room), or null when the stage is full.
     *
     * @return array{0: array, 1: bool}|null
     */
    public function approve(string $key, string $text, string $asker, string $by): ?array
    {
        return $this->locked(function () use ($key, $text, $asker, $by) {
            $stage = $this->cache->get('wb:stage', []);
            foreach ($stage as $q) {
                if ($q['key'] === $key) {
                    return [$q + ['votes' => count($this->cache->get("wb:votes:{$key}", []))], false];
                }
            }
            if (count($stage) >= self::MAX_QUESTIONS) {
                return null;
            }
            $question = ['key' => $key, 'text' => $text, 'asker' => $asker, 'approvedBy' => $by, 'at' => now()->getTimestampMs()];
            $stage[] = $question;
            $this->cache->put('wb:stage', $stage, self::KEEP_SECONDS);

            return [$question + ['votes' => 0], true];
        });
    }

    /** One upvote per identity: the new count, null for no such question, false for a second vote. */
    public function vote(string $key, string $identity): int|false|null
    {
        return $this->locked(function () use ($key, $identity) {
            if (! in_array($key, array_column($this->cache->get('wb:stage', []), 'key'), true)) {
                return null;
            }
            $voters = $this->cache->get("wb:votes:{$key}", []);
            if (in_array($identity, $voters, true)) {
                return false;
            }
            $voters[] = $identity;
            $this->cache->put("wb:votes:{$key}", $voters, self::KEEP_SECONDS);

            return count($voters);
        });
    }

    private function locked(callable $fn): mixed
    {
        return $this->cache->lock('wb:lock', 5)->block(3, $fn);
    }
}
