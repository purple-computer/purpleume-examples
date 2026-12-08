<?php
// What POST /token answers, without the HTTP part, so the tests can call it.

declare(strict_types=1);

require_once __DIR__ . '/token.php';

/** @return array{0: int, 1: array<string, string>} */
function issue(string $body, string $secret, string $passcode): array
{
    if (strlen($passcode) < 12) {
        return [500, ['error' => 'Set ROOM_PASSCODE to at least 12 characters']];
    }
    try {
        key_id_from_secret($secret);
    } catch (InvalidArgumentException) {
        return [500, ['error' => 'Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)']];
    }
    $req = json_decode($body, true);
    if (!is_array($req) || !is_string($req['passcode'] ?? null) || !is_string($req['room'] ?? null)) {
        return [400, ['error' => 'Send JSON with room and passcode']];
    }
    // Who: whoever knows the passcode. Replace this with your own sign-in.
    // Hashing first makes both sides the same length.
    if (!hash_equals(hash('sha256', $passcode), hash('sha256', $req['passcode']))) {
        return [401, ['error' => 'Wrong passcode']];
    }
    // Which room: any valid name. Decide this from your own data in your application.
    if (!preg_match(ROOM_RE, $req['room'])) {
        return [400, ['error' => 'room must be 1-128 characters of A-Z a-z 0-9 _ . : -']];
    }
    // The server picks the identity, so nobody can join as someone else.
    $identity = 'guest-' . bin2hex(random_bytes(4));
    $token = mint_token($secret, $req['room'], $identity, 600);
    return [200, ['token' => $token, 'identity' => $identity, 'room' => $req['room']]];
}
