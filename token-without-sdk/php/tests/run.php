<?php
// php tests/run.php: checks the token against the test vectors, and POST /token.

declare(strict_types=1);

require_once __DIR__ . '/../issue.php';

$failures = 0;
function check(bool $ok, string $what): void
{
    global $failures;
    echo ($ok ? 'ok   ' : 'FAIL ') . $what . "\n";
    if (!$ok) {
        $failures++;
    }
}

function claims_of(string $token): array
{
    $part = explode('.', $token)[1];
    return json_decode(base64_decode(strtr($part, '-_', '+/')), true);
}

$vectors = [];
foreach (['token_vectors.json', 'extra_token_vectors.json'] as $f) {
    $file = json_decode(file_get_contents(__DIR__ . '/../../testdata/' . $f), true, 512, JSON_THROW_ON_ERROR);
    $vectors = array_merge($vectors, $file['vectors']);
}

foreach ($vectors as $v) {
    $n = $v['name'];
    $c = $v['claims'];
    check(key_id_from_secret($v['secret']) === $c['iss'], "$n: key id");
    if (isset($v['keyMaterialHex'])) {
        check(bin2hex(key_material($v['secret'])) === $v['keyMaterialHex'], "$n: key material");
        check(bin2hex(signing_seed($v['secret'])) === $v['ed25519SeedHex'], "$n: seed");
        check(public_key($v['secret']) === $v['publicKey'], "$n: public key");
        check(header_json($c['iss']) === $v['headerJson'], "$n: header");
    }
    check(payload_json($c) === $v['payloadJson'], "$n: payload");
    check(sign_claims($v['secret'], $c) === $v['token'], "$n: token");
}

$secret = $vectors[0]['secret'];
$c = claims_of(mint_token($secret, 'standup', 'user-42', 600, 1794700800));
check($c['iat'] === 1794700800 && $c['exp'] === 1794701400 && $c['region'] === 'global', 'mint_token: times and region');
foreach ([['pum_sk_nope', 'a', 'b', 600], [$secret, 'no spaces', 'b', 600], [$secret, 'a', 'b', 30]] as [$s, $r, $i, $t]) {
    try {
        mint_token($s, $r, $i, $t);
        check(false, "mint_token refuses $r/$t");
    } catch (InvalidArgumentException) {
        check(true, "mint_token refuses $r/$t");
    }
}

$passcode = 'correct horse battery';
check(issue('{"room":"standup","passcode":"wrong passcode!"}', $secret, $passcode)[0] === 401, 'issue: wrong passcode is 401');
check(issue('not json', $secret, $passcode)[0] === 400, 'issue: not JSON is 400');
check(issue('{"room":"bad room","passcode":"correct horse battery"}', $secret, $passcode)[0] === 400, 'issue: bad room is 400');
check(issue('{}', '', $passcode)[0] === 500, 'issue: 500 without a secret');
check(issue('{}', $secret, 'short')[0] === 500, 'issue: 500 with a short passcode');
[$status, $out] = issue('{"room":"standup","passcode":"correct horse battery","identity":"admin"}', $secret, $passcode);
$c = claims_of($out['token'] ?? '..');
check($status === 200 && $c['room'] === 'standup' && $c['sub'] === $out['identity']
    && preg_match('/^guest-[0-9a-f]{8}$/D', $out['identity']) === 1, 'issue: token with an identity chosen by the server');

echo $failures === 0 ? "all passed\n" : "$failures failed\n";
exit($failures === 0 ? 0 : 1);
