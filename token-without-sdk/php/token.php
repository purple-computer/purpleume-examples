<?php
// Signs a purpleUMe connection token with ext-sodium only.
// The same steps, in the same order, are in every folder of this example.

declare(strict_types=1);

const SECRET_RE = '/^pum_sk_([0-7][0-9A-HJKMNP-TV-Z]{25})_[A-Za-z0-9_-]{43}$/D';
const ROOM_RE = '/^[A-Za-z0-9_.:-]{1,128}$/D';
const IDENTITY_RE = '/^[A-Za-z0-9_.:@-]{1,128}$/D';

/** Step 1: the API key id, which goes in the header (kid) and in iss. */
function key_id_from_secret(string $secret): string
{
    if (!preg_match(SECRET_RE, $secret, $m)) {
        throw new InvalidArgumentException('PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)');
    }
    return 'key_' . $m[1];
}

function key_material(string $secret): string
{
    return hash_hmac('sha256', 'rtc-token-v1', $secret, true);
}

/** Step 2: HMAC-SHA256(secret, "rtc-token-v1"), then HMAC-SHA256(that, "rtc-token-ed25519-v1") is the seed. */
function signing_seed(string $secret): string
{
    return hash_hmac('sha256', 'rtc-token-ed25519-v1', key_material($secret), true);
}

/** The public key the media servers hold, base64url. Only for comparing with the test vectors. */
function public_key(string $secret): string
{
    return b64url(sodium_crypto_sign_publickey(sodium_crypto_sign_seed_keypair(signing_seed($secret))));
}

/**
 * Step 3: JSON written by hand, so that the bytes are the same in every language.
 * Short escapes for " \ \b \t \n \f \r; other control characters and U+2028,
 * U+2029 as a backslash, u and 4 lowercase hex digits; everything else as it is (UTF-8).
 * U+2028 is the bytes E2 80 A8 and U+2029 is E2 80 A9.
 */
function json_string(string $s): string
{
    $short = ['"' => '\\"', '\\' => '\\\\', "\x08" => '\\b', "\t" => '\\t', "\n" => '\\n', "\x0c" => '\\f', "\r" => '\\r'];
    $escaped = preg_replace_callback(
        '/["\\\\\x00-\x1f\x{2028}\x{2029}]/u',
        fn (array $m): string => $short[$m[0]] ?? sprintf('\\u%04x', strlen($m[0]) === 1 ? ord($m[0]) : 0x2028 + ord($m[0][2]) - 0xa8),
        $s,
    );
    return '"' . $escaped . '"';
}

function json_bool(bool $b): string
{
    return $b ? 'true' : 'false';
}

/**
 * Members in this order, optional ones only when set:
 * iss aud sub jti iat nbf exp room region name metadata
 * grants{publish subscribe sources message} moderation maxResolution moderationMode
 */
function payload_json(array $c): string
{
    $parts = [
        '"iss":' . json_string($c['iss']),
        '"aud":' . json_string($c['aud']),
        '"sub":' . json_string($c['sub']),
        '"jti":' . json_string($c['jti']),
        '"iat":' . (int) $c['iat'],
        '"nbf":' . (int) $c['nbf'],
        '"exp":' . (int) $c['exp'],
        '"room":' . json_string($c['room']),
        '"region":' . json_string($c['region']),
    ];
    if (($c['name'] ?? '') !== '') {
        $parts[] = '"name":' . json_string($c['name']);
    }
    if (($c['metadata'] ?? '') !== '') {
        $parts[] = '"metadata":' . json_string($c['metadata']);
    }
    if (isset($c['grants'])) {
        $g = [];
        $grants = $c['grants'];
        if (is_bool($grants['publish'] ?? null)) {
            $g[] = '"publish":' . json_bool($grants['publish']);
        }
        if (is_bool($grants['subscribe'] ?? null)) {
            $g[] = '"subscribe":' . json_bool($grants['subscribe']);
        }
        if (isset($grants['sources'])) {
            // An empty list is kept: it means nothing may be published.
            $g[] = '"sources":[' . implode(',', array_map('json_string', $grants['sources'])) . ']';
        }
        if (is_bool($grants['message'] ?? null)) {
            $g[] = '"message":' . json_bool($grants['message']);
        }
        $parts[] = '"grants":{' . implode(',', $g) . '}';
    }
    if (is_bool($c['moderation'] ?? null)) {
        $parts[] = '"moderation":' . json_bool($c['moderation']);
    }
    if (($c['maxResolution'] ?? '') !== '') {
        $parts[] = '"maxResolution":' . json_string($c['maxResolution']);
    }
    if (($c['moderationMode'] ?? '') !== '') {
        $parts[] = '"moderationMode":' . json_string($c['moderationMode']);
    }
    return '{' . implode(',', $parts) . '}';
}

function header_json(string $keyId): string
{
    return '{"alg":"EdDSA","typ":"JWT","kid":' . json_string($keyId) . '}';
}

function b64url(string $bytes): string
{
    return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
}

/** Step 4: base64url(header).base64url(payload), signed with Ed25519. */
function sign_claims(string $secret, array $claims): string
{
    $keyId = key_id_from_secret($secret);
    $claims['iss'] = $keyId;
    $claims['aud'] = 'rtc';
    $input = b64url(header_json($keyId)) . '.' . b64url(payload_json($claims));
    $keypair = sodium_crypto_sign_seed_keypair(signing_seed($secret));
    $signature = sodium_crypto_sign_detached($input, sodium_crypto_sign_secretkey($keypair));
    return $input . '.' . b64url($signature);
}

/**
 * A token for one participant in one room, valid for $ttl seconds (60 to 86400).
 * $optional: name, metadata, grants, maxResolution.
 */
function mint_token(string $secret, string $room, string $identity, int $ttl = 600, ?int $now = null, array $optional = []): string
{
    if (!preg_match(ROOM_RE, $room)) {
        throw new InvalidArgumentException('room must be 1-128 characters of A-Z a-z 0-9 _ . : -');
    }
    if (!preg_match(IDENTITY_RE, $identity)) {
        throw new InvalidArgumentException('identity must be 1-128 characters of A-Z a-z 0-9 _ . : @ -');
    }
    if ($ttl < 60 || $ttl > 86400) {
        throw new InvalidArgumentException('ttl must be 60 to 86400 seconds');
    }
    $iat = $now ?? time();
    return sign_claims($secret, [
        'sub' => $identity,
        'jti' => bin2hex(random_bytes(16)),
        'iat' => $iat,
        'nbf' => $iat,
        'exp' => $iat + $ttl,
        'room' => $room,
        'region' => 'global',
    ] + $optional);
}
