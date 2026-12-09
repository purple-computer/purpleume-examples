<?php

namespace App\Services;

use Illuminate\Contracts\Cache\Repository;
use Illuminate\Support\Str;
use Purpleume\AccessToken;
use Purpleume\Exception\ApiException;
use Purpleume\Grants;
use Purpleume\PurpleumeClient;

/**
 * The meet-and-greet: the talent stays in one room for the whole event, and
 * fans with a ticket are let in one at a time. The queue and the clock are
 * this application's; purpleUMe is told only who may join, and when a turn
 * ends. Everything is kept in Laravel's cache (Redis when deployed).
 */
class Meeting
{
    public const TALENT_IDENTITY = 'talent';

    /** Topic of the server's message when a turn starts: its end time. */
    public const TURN_TOPIC = 'turn';

    /** How long a called fan has to join before the next fan is called. */
    public const JOIN_WINDOW_MS = 45_000;

    /** How often, at most, the server asks purpleUMe whether the called fan has joined. */
    private const CHECK_EVERY_MS = 2_000;

    public function __construct(
        private Repository $cache,
        private AccessToken $tokens,
        private PurpleumeClient $purpleume,
        private string $room,
    ) {
    }

    public function room(): string
    {
        return $this->room;
    }

    // Tickets ---------------------------------------------------------------

    public function ticket(string $id): ?Ticket
    {
        $values = $this->cache->get("fm:ticket:{$id}");

        return is_array($values) ? Ticket::fromArray($values) : null;
    }

    public function ticketByCode(mixed $code): ?Ticket
    {
        if (! is_string($code) || ! Str::isUuid($code)) {
            return null;
        }
        $id = $this->cache->get("fm:code:{$code}");

        return is_string($id) ? $this->ticket($id) : null;
    }

    /** @return list<Ticket> */
    public function issue(int $count, int $turnSeconds): array
    {
        return $this->locked(function () use ($count, $turnSeconds) {
            $issued = [];
            for ($i = 0; $i < $count; $i++) {
                // A random UUID as the code: 122 random bits, so a code cannot be guessed.
                $t = new Ticket(id: bin2hex(random_bytes(4)), code: (string) Str::uuid(), turnSeconds: $turnSeconds);
                $this->save($t);
                $this->cache->forever("fm:code:{$t->code}", $t->id);
                $issued[] = $t;
            }
            $this->cache->forever('fm:tickets', [...$this->ids('fm:tickets'), ...array_map(fn (Ticket $t) => $t->id, $issued)]);

            return $issued;
        });
    }

    /** @return list<Ticket> the last 100 tickets issued */
    public function tickets(): array
    {
        return $this->load(array_slice($this->ids('fm:tickets'), -100));
    }

    /** Puts an unused ticket in the queue with the name the talent will see. */
    public function redeem(Ticket $t, string $name): void
    {
        $this->locked(function () use ($t, $name) {
            $t = $this->ticket($t->id);
            if ($t?->status !== 'unused') {
                return; // already queued: the same ticket opened again
            }
            $this->save($t->with(status: 'queued', name: $name, queuedAt: self::now()));
            $this->cache->forever('fm:queue', [...$this->ids('fm:queue'), $t->id]);
        });
    }

    /** @return list<Ticket> */
    public function queued(): array
    {
        return array_values(array_filter($this->load($this->ids('fm:queue')), fn (Ticket $t) => $t->status === 'queued'));
    }

    public function current(): ?Ticket
    {
        $id = $this->cache->get('fm:turn');

        return is_string($id) && $id !== '' ? $this->ticket($id) : null;
    }

    public function paused(): bool
    {
        return $this->cache->get('fm:paused') === true;
    }

    public function pause(bool $paused): void
    {
        $this->cache->forever('fm:paused', $paused);
    }

    // purpleUMe -------------------------------------------------------------

    /** The fan's token, only while it is their turn: a short ttl, the ticket's identity, video moderated. */
    public function fanToken(Ticket $t): ?string
    {
        if ($t->status !== 'called' && $t->status !== 'live') {
            return null;
        }

        return $this->tokens->mint(
            room: $this->room,
            identity: $t->identity(),
            name: $t->name,
            ttl: 60, // seconds to join; people already in the room stay connected
            // Written out: a token without grants allows everything.
            grants: new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false),
            // Check this fan's video whatever the project's default is.
            moderation: true,
        );
    }

    /** The talent's token: camera and microphone for the whole event. */
    public function talentToken(): string
    {
        return $this->tokens->mint(
            room: $this->room,
            identity: self::TALENT_IDENTITY,
            name: 'Talent',
            ttl: 300,
            grants: new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false),
        );
    }

    /** Ends the turn now (the staff's button): null when nobody is on a turn. */
    public function endCurrent(): ?Ticket
    {
        return $this->locked(function () {
            $turn = $this->current();
            if ($turn !== null) {
                $this->endTurn($turn);
            }

            return $turn;
        });
    }

    /**
     * Moves the event on. Every poll of the fans' and the talent's pages calls
     * it, so no timer process is needed. It starts the countdown once the
     * called fan is really in the room, ends the turn on time, and calls the
     * next fan. One cache lock keeps two polls from doing it together.
     */
    // purpleume:excerpt start
    public function tick(): ?Ticket
    {
        return $this->locked(function () {
            $now = self::now();
            $turn = $this->current();
            if ($turn?->status === 'called' && $now - (int) $this->cache->get('fm:checkedAt', 0) >= self::CHECK_EVERY_MS) {
                $this->cache->forever('fm:checkedAt', $now);
                if ($this->inRoom($turn->identity())) {
                    $turn = $turn->with(status: 'live', endsAt: $now + $turn->turnSeconds * 1000);
                    $this->save($turn);
                    // Both pages show the same countdown from this end time.
                    $this->purpleume->rooms->sendMessage($this->room, [
                        'topic' => self::TURN_TOPIC,
                        'payload' => json_encode(['fan' => $turn->identity(), 'endsAt' => $turn->endsAt]),
                    ]);
                } elseif ($now - $turn->calledAt > self::JOIN_WINDOW_MS) {
                    // No show: they keep the ticket and can queue again.
                    $this->save($turn->with(status: 'unused'));
                    $this->dequeue($turn);
                    $turn = null;
                }
            }
            if ($turn?->status === 'live' && $now >= $turn->endsAt) {
                $this->endTurn($turn);
                $turn = null;
            }
            if ($turn === null && ! $this->paused() && ($next = $this->queued()[0] ?? null)) {
                $turn = $next->with(status: 'called', calledAt: $now);
                $this->save($turn);
                $this->cache->forever('fm:turn', $turn->id);
            }

            return $turn;
        });
    }
    // purpleume:excerpt end

    /** The ticket is used, and the fan leaves the room. The ban keeps their token from bringing them back. */
    private function endTurn(Ticket $t): void
    {
        $this->save($t->with(status: 'used'));
        $this->dequeue($t);
        try {
            $this->purpleume->participants->remove($this->room, $t->identity(), ban: true);
        } catch (ApiException $e) {
            if ($e->errorCode !== 'not_found') {
                throw $e; // not_found: they had already left
            }
        }
    }

    private function inRoom(string $identity): bool
    {
        try {
            $page = $this->purpleume->participants->list($this->room);
        } catch (ApiException $e) {
            if ($e->errorCode === 'not_found') {
                return false; // the room is empty
            }
            throw $e;
        }

        return in_array($identity, array_column($page->data, 'identity'), true);
    }

    // The cache -------------------------------------------------------------

    /**
     * Runs $work while holding the event's lock. With Redis, every PHP worker
     * and server shares it.
     *
     * @template T
     *
     * @param  callable(): T  $work
     * @return T
     */
    private function locked(callable $work): mixed
    {
        return $this->cache->lock('fm:lock', 10)->block(5, $work);
    }

    private function save(Ticket $t): void
    {
        $this->cache->forever("fm:ticket:{$t->id}", $t->toArray());
    }

    private function dequeue(Ticket $t): void
    {
        $this->cache->forever('fm:queue', array_values(array_diff($this->ids('fm:queue'), [$t->id])));
        if ($this->cache->get('fm:turn') === $t->id) {
            $this->cache->forever('fm:turn', '');
        }
    }

    /** @return list<string> */
    private function ids(string $key): array
    {
        $ids = $this->cache->get($key);

        return is_array($ids) ? array_values($ids) : [];
    }

    /**
     * @param  list<string>  $ids
     * @return list<Ticket>
     */
    private function load(array $ids): array
    {
        return array_values(array_filter(array_map(fn (string $id) => $this->ticket($id), $ids)));
    }

    /** Milliseconds since the Unix epoch; the tests move it with $this->travel(). */
    public static function now(): int
    {
        return (int) now()->getTimestampMs();
    }
}
