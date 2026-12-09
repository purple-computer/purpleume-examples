<?php

namespace App\Services;

use Illuminate\Contracts\Cache\Repository;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Cookie;

/**
 * Who is who. Presenters sign in with PRESENTER_PASSCODE; attendees type a
 * name and get a cookie with a random session, kept in the cache. The role is
 * part of the identity in the room (presenter-..., attendee-...), so every
 * page can tell who presents.
 */
class People
{
    public const ATTENDEE_COOKIE = 'webinar-attendee';

    private const ATTENDEE_SECONDS = 12 * 3600;

    public function __construct(private Repository $cache, private PresenterSession $presenters)
    {
    }

    /**
     * The person behind a request, or null before they joined. Never read
     * from the request body: the cookies decide.
     *
     * @return array{role: string, identity: string, name: string}|null
     */
    public function of(Request $request): ?array
    {
        $presenter = $this->presenters->presenter($request);
        if ($presenter !== null) {
            return ['role' => 'presenter', 'identity' => "presenter-{$presenter['id']}", 'name' => $presenter['name']];
        }
        $session = $request->cookies->get(self::ATTENDEE_COOKIE);
        if (! is_string($session) || ! preg_match('/^[\w-]{32}$/', $session)) {
            return null;
        }
        $attendee = $this->cache->get('wb:attendee:'.hash('sha256', $session));

        return is_array($attendee) ? ['role' => 'attendee', 'identity' => "attendee-{$attendee['id']}", 'name' => $attendee['name']] : null;
    }

    /** A new attendee with this name, and the cookie that says so. */
    public function joinAsAttendee(string $name, Request $request): Cookie
    {
        $session = rtrim(strtr(base64_encode(random_bytes(24)), '+/', '-_'), '=');
        $this->cache->put('wb:attendee:'.hash('sha256', $session), ['id' => bin2hex(random_bytes(6)), 'name' => $name], self::ATTENDEE_SECONDS);

        return Cookie::create(
            self::ATTENDEE_COOKIE,
            $session,
            expire: time() + self::ATTENDEE_SECONDS,
            secure: $request->isSecure(),
            httpOnly: true,
            sameSite: Cookie::SAMESITE_LAX,
        );
    }

    /** A display name of 1 to 40 characters without control characters, or null. */
    public static function cleanName(mixed $value): ?string
    {
        $name = is_string($value) ? trim($value) : '';
        if ($name === '' || mb_strlen($name) > 40 || preg_match('/\p{Cc}/u', $name) !== 0) {
            return null;
        }

        return $name;
    }
}
