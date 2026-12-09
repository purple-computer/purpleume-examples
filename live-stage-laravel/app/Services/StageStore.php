<?php

namespace App\Services;

use Illuminate\Cache\Repository;
use Illuminate\Support\Str;

/**
 * The stage in Laravel's cache: who raised a hand and who is on stage. With
 * Redis (CACHE_STORE=redis) it survives restarts and every PHP worker and
 * server sees the same stage. Every change happens while holding one cache
 * lock, so the host bringing a viewer on stage and the viewer lowering their
 * hand at the same moment never both win.
 *
 * A viewer is ['id', 'name', 'state' (audience, raised or stage),
 * 'stageIdentity', 'raisedAt', 'seen'].
 */
class StageStore
{
    /** A raised hand whose page has not asked for this long is dropped: they closed the page. */
    public const HAND_TTL_SECONDS = 20;

    /** How many viewers can be on stage at once, besides the host. */
    public const STAGE_MAX = 3;

    /** How long a viewer is remembered after their page last asked. */
    public const VIEWER_TTL_SECONDS = 24 * 3600;

    /** How many raised hands the host sees at most. */
    public const HANDS_MAX = 50;

    private const PREFIX = 'live-stage:';

    /** @param \Closure(): float $now seconds, for the tests */
    public function __construct(private Repository $cache, private ?\Closure $now = null)
    {
    }

    /**
     * A new identity for one turn on stage. A new one each turn, so that a
     * token from an earlier turn cannot bring the viewer back on stage.
     */
    public static function newStageIdentity(string $id): string
    {
        return "{$id}.stage-".substr(str_replace('-', '', (string) Str::uuid()), 0, 8);
    }

    /**
     * The viewer as stored, or a new one in the audience. Also notes that
     * their page is still open, and sets the name when one is given.
     */
    public function touch(string $id, ?string $name = null): array
    {
        return $this->locked(function () use ($id, $name) {
            $v = $this->viewer($id) ?? ['id' => $id, 'name' => '', 'state' => 'audience', 'stageIdentity' => '', 'raisedAt' => 0.0];
            $v['seen'] = $this->now();
            if ($name !== null) {
                $v['name'] = $name;
            }

            return $this->save($v);
        });
    }

    /** Raises or lowers the hand. A viewer on stage stays on stage. */
    public function setHand(string $id, bool $raised): array
    {
        return $this->locked(function () use ($id, $raised) {
            $v = $this->viewer($id) ?? ['id' => $id, 'name' => '', 'state' => 'audience', 'stageIdentity' => '', 'raisedAt' => 0.0];
            $v['seen'] = $this->now();
            if ($v['state'] !== 'stage') {
                $v['state'] = $raised ? 'raised' : 'audience';
                $v['raisedAt'] = $raised ? ($v['raisedAt'] ?: $this->now()) : 0.0;
            }

            return $this->save($v);
        });
    }

    /**
     * Raised hands of open pages, oldest first, and the viewers on stage.
     *
     * @return array{hands: list<array>, stage: list<array>}
     */
    public function list(): array
    {
        $all = array_filter(array_map(fn ($id) => $this->viewer($id), $this->active()));
        $hands = array_values(array_filter($all, fn ($v) => $v['state'] === 'raised' && $this->fresh($v)));
        usort($hands, fn ($a, $b) => $a['raisedAt'] <=> $b['raisedAt']);
        $stage = array_values(array_filter($all, fn ($v) => $v['state'] === 'stage'));

        return ['hands' => array_slice($hands, 0, self::HANDS_MAX), 'stage' => $stage];
    }

    /**
     * Moves a viewer whose hand is up to the stage, with $identity as their
     * stage identity. Refused when the hand is not up (any more) or the stage
     * is full.
     *
     * @return 'ok'|'not_raised'|'full'
     */
    public function bring(string $id, string $identity): string
    {
        return $this->locked(function () use ($id, $identity) {
            $v = $this->viewer($id);
            if ($v === null || $v['state'] !== 'raised' || ! $this->fresh($v)) {
                return 'not_raised';
            }
            if (count($this->list()['stage']) >= self::STAGE_MAX) {
                return 'full';
            }
            $this->save([...$v, 'state' => 'stage', 'stageIdentity' => $identity, 'raisedAt' => 0.0]);

            return 'ok';
        });
    }

    /** Back to the audience. Returns the stage identity they had, or null if they were not on stage. */
    public function sendBack(string $id): ?string
    {
        return $this->locked(function () use ($id) {
            $v = $this->viewer($id);
            if ($v === null || $v['state'] !== 'stage') {
                return null;
            }
            $this->save([...$v, 'state' => 'audience', 'stageIdentity' => '']);

            return $v['stageIdentity'];
        });
    }

    private function viewer(string $id): ?array
    {
        $v = $this->cache->get(self::PREFIX."viewer:{$id}");

        return is_array($v) ? $v : null;
    }

    /** Saves the viewer, and keeps the list of raised hands and guests in step. Call inside the lock. */
    private function save(array $v): array
    {
        $this->cache->put(self::PREFIX."viewer:{$v['id']}", $v, self::VIEWER_TTL_SECONDS);
        $active = array_values(array_filter($this->active(), fn ($id) => $id !== $v['id'] && $this->viewer($id) !== null));
        if ($v['state'] !== 'audience') {
            $active[] = $v['id'];
        }
        $this->cache->forever(self::PREFIX.'active', $active);

        return $v;
    }

    /** @return list<string> the ids of viewers whose hand is up or who are on stage */
    private function active(): array
    {
        return (array) $this->cache->get(self::PREFIX.'active', []);
    }

    private function fresh(array $v): bool
    {
        return $this->now() - $v['seen'] <= self::HAND_TTL_SECONDS;
    }

    private function now(): float
    {
        return $this->now ? ($this->now)() : microtime(true);
    }

    /**
     * @template T
     *
     * @param  callable(): T  $change
     * @return T
     */
    private function locked(callable $change): mixed
    {
        return $this->cache->lock(self::PREFIX.'lock', 5)->block(3, $change);
    }
}
