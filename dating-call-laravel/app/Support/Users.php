<?php

namespace App\Support;

/**
 * A stand-in for your users and your matching. In your application, the
 * user comes from your sign-in and "may these two call each other" from your
 * own matches table.
 */
class Users
{
    public const ALL = [
        'alex' => 'Alex',
        'sam' => 'Sam',
    ];

    public static function exists(mixed $id): bool
    {
        return is_string($id) && array_key_exists($id, self::ALL);
    }

    public static function name(string $id): string
    {
        return self::ALL[$id] ?? $id;
    }

    /**
     * The people this user is matched with, and so may call. Here everyone is
     * matched with everyone else.
     *
     * @return array<string, string> id => name
     */
    public static function matchesOf(string $id): array
    {
        return array_filter(self::ALL, fn (string $name, string $other) => $other !== $id, ARRAY_FILTER_USE_BOTH);
    }

    public static function areMatched(string $a, string $b): bool
    {
        return $a !== $b && array_key_exists($b, self::matchesOf($a));
    }
}
