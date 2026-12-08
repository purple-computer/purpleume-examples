<?php

declare(strict_types=1);

namespace RestPhp;

use Purpleume\Exception\ApiException;
use Purpleume\Exception\PurpleumeException;
use Purpleume\Exception\ValidationException;

/**
 * The pages of the console. public/index.php passes the request in and sends
 * the Response back; the tests call handle() directly.
 *
 * Every page but the sign-in needs the operator's session, and every POST a
 * CSRF token from the session, so another site cannot press the buttons.
 */
final class App
{
    public function __construct(
        private readonly ?Console $console,
        private readonly string $passcode,
        private readonly Lockout $lockout,
        private readonly ?string $configError = null,
    ) {
    }

    /**
     * @param array<string, mixed> $query   $_GET
     * @param array<string, mixed> $post    $_POST
     * @param array<string, mixed> $session $_SESSION, changed in place
     */
    public function handle(string $method, string $path, array $query, array $post, array &$session, string $ip): Response
    {
        if ($path === '/healthz') {
            return new Response(200, '{"ok":true}', ['Content-Type' => 'application/json']);
        }
        if ($this->configError !== null) {
            return $this->page(500, 'error', ['message' => $this->configError], $session);
        }

        $session['csrf'] ??= bin2hex(random_bytes(32));
        if ($method === 'POST' && !hash_equals($session['csrf'], self::str($post, 'csrf'))) {
            return $this->page(403, 'error', ['message' => 'The form expired. Go back, reload the page and try again.'], $session);
        }

        if ($path === '/signin' && $method === 'POST') {
            return $this->signIn(self::str($post, 'passcode'), $session, $ip);
        }
        if ($path === '/signout' && $method === 'POST') {
            $session = [];

            return self::redirect('/');
        }
        if (($session['operator'] ?? false) !== true) {
            return $method === 'GET' && $path === '/'
                ? $this->page(200, 'signin', [], $session)
                : self::redirect('/');
        }

        try {
            return match ([$method, $path]) {
                ['GET', '/'] => $this->page(200, 'rooms', ['rooms' => $this->console->rooms()], $session),
                ['GET', '/room'] => $this->roomPage(self::str($query, 'name'), $session),
                ['POST', '/room/close'] => $this->act($session, 'close room', $post, fn (string $room) => $this->console->close($room), 'Closed %s. Everyone in it was disconnected.', '/'),
                ['POST', '/room/message'] => $this->act($session, 'message', $post, fn (string $room) => $this->console->announce($room, self::str($post, 'payload')), 'Sent the announcement to %s.'),
                ['POST', '/participant/remove'] => $this->act($session, self::bool($post, 'ban') ? 'remove and ban' : 'remove', $post, fn (string $room, string $id) => $this->console->remove($room, $id, self::bool($post, 'ban')), 'Removed %2$s from %1$s.'),
                ['POST', '/participant/mute'] => $this->act($session, self::bool($post, 'muted') ? 'mute' : 'unmute', $post, fn (string $room, string $id) => $this->console->muteMicrophone($room, $id, self::bool($post, 'muted')), self::bool($post, 'muted') ? 'Muted the microphone of %2$s until the room closes.' : 'Unmuted %2$s.'),
                ['POST', '/token'] => $this->mint($post, $session),
                default => $this->page(404, 'error', ['message' => 'Not found.'], $session),
            };
        } catch (ApiException $e) {
            // purpleUMe refused the call; show its stable code (not_found, rate_limited, ...).
            return $this->page($e->status >= 400 && $e->status < 600 ? $e->status : 502, 'error', ['message' => "{$e->errorCode}: {$e->getMessage()}"], $session);
        } catch (PurpleumeException $e) {
            // No answer from purpleUMe (network, timeout): the SDK already retried.
            return $this->page(502, 'error', ['message' => 'Could not reach purpleUMe: ' . $e->getMessage()], $session);
        }
    }

    private function signIn(string $given, array &$session, string $ip): Response
    {
        if ($this->lockout->blocked($ip)) {
            return $this->page(429, 'signin', ['error' => 'Too many wrong passcodes. Wait a minute.'], $session);
        }
        // Both sides hashed first, so the comparison takes the same time whatever the length.
        if (!hash_equals(hash('sha256', $this->passcode), hash('sha256', $given))) {
            $this->lockout->fail($ip);

            return $this->page(401, 'signin', ['error' => 'Wrong passcode.'], $session);
        }
        // A new session id after signing in, so an id planted before cannot be used.
        $session = ['operator' => true, 'csrf' => bin2hex(random_bytes(32)), '_regenerate' => true];

        return self::redirect('/');
    }

    private function roomPage(string $name, array &$session): Response
    {
        try {
            return $this->page(200, 'room', $this->console->room($name) + ['name' => $name], $session);
        } catch (ApiException $e) {
            if ($e->errorCode === 'not_found') {
                return $this->page(404, 'error', ['message' => "Nobody is in {$name}: the room is not open."], $session);
            }
            throw $e;
        } catch (ValidationException $e) {
            return $this->page(400, 'error', ['message' => $e->getMessage()], $session);
        }
    }

    /** Runs an action on a room (and a participant), writes it to the audit log, and goes back with a message. */
    private function act(array &$session, string $what, array $post, \Closure $action, string $done, ?string $back = null): Response
    {
        $room = self::str($post, 'room');
        $identity = self::str($post, 'identity');
        try {
            $action($room, $identity);
            self::audit($what, $room, $identity);
            $session['flash'] = sprintf($done, $room, $identity);
        } catch (ValidationException $e) {
            $session['flash'] = $e->getMessage();
        } catch (ApiException $e) {
            $session['flash'] = $e->errorCode === 'not_found' ? "Nobody is in {$room} any more." : "{$e->errorCode}: {$e->getMessage()}";
            $back = '/';
        } catch (PurpleumeException $e) {
            // The call may or may not have gone through: say so, and let the operator look.
            $session['flash'] = "Could not reach purpleUMe, so it is not known whether this was done: {$e->getMessage()}";
        }

        return self::redirect($back ?? '/room?' . http_build_query(['name' => $room]));
    }

    private function mint(array $post, array &$session): Response
    {
        $room = self::str($post, 'room');
        $identity = self::str($post, 'identity');
        try {
            $session['token'] = ['room' => $room, 'value' => $this->console->token($room, $identity, self::bool($post, 'publish'))];
            self::audit('token', $room, $identity);
        } catch (ValidationException $e) {
            $session['flash'] = $e->getMessage();
        }

        return self::redirect('/');
    }

    /** Renders templates/<name>.php inside templates/layout.php. */
    private function page(int $status, string $template, array $vars, array &$session): Response
    {
        $vars += [
            'csrf' => $session['csrf'] ?? '',
            'signedIn' => ($session['operator'] ?? false) === true,
            'flash' => $session['flash'] ?? null,
            'token' => $session['token'] ?? null,
            'tokenTtl' => Console::TOKEN_TTL,
        ];
        // Shown once.
        unset($session['flash'], $session['token']);
        $render = static function (string $file, array $vars): string {
            extract($vars, EXTR_SKIP);
            ob_start();
            require $file;

            return (string) ob_get_clean();
        };
        $content = $render(__DIR__ . "/../templates/{$template}.php", $vars);
        $html = $render(__DIR__ . '/../templates/layout.php', ['content' => $content] + $vars);

        return new Response($status, $html, ['Content-Type' => 'text/html; charset=utf-8']);
    }

    private static function redirect(string $to): Response
    {
        return new Response(303, '', ['Location' => $to]);
    }

    private static function str(array $from, string $key): string
    {
        return is_string($from[$key] ?? null) ? trim($from[$key]) : '';
    }

    private static function bool(array $from, string $key): bool
    {
        return in_array($from[$key] ?? null, ['1', 'true', 'on'], true);
    }

    /** What an operator did. A real back office keeps this in a database, with who and why. */
    private static function audit(string $what, string $room, string $identity): void
    {
        error_log(sprintf('audit: %s room="%s" identity="%s"', $what, $room, $identity));
    }
}
