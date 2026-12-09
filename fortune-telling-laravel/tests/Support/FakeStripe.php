<?php

namespace Tests\Support;

use Stripe\HttpClient\ClientInterface;

/**
 * Stands in for Stripe's API: records each request stripe-php sends and
 * answers like Stripe would, without a network or a Stripe account.
 */
class FakeStripe implements ClientInterface
{
    /** @var list<array{method: string, path: string, params: array, headers: list<string>}> */
    public array $requests = [];

    /** Set to make the next capture fail like a network error. */
    public bool $failNextCapture = false;

    public function request($method, $absUrl, $headers, $params, $hasFile, $apiMode = 'v1', $maxNetworkRetries = null)
    {
        $path = (string) parse_url($absUrl, PHP_URL_PATH);
        $this->requests[] = ['method' => strtoupper($method), 'path' => $path, 'params' => $params, 'headers' => $headers];

        if ($path === '/v1/checkout/sessions') {
            return [json_encode(['id' => 'cs_test_1', 'object' => 'checkout.session', 'url' => 'https://checkout.stripe.com/c/pay/cs_test_1']), 200, []];
        }
        if (preg_match('#^/v1/payment_intents/([^/]+)/(capture|cancel)$#', $path, $m) === 1) {
            if ($m[2] === 'capture' && $this->failNextCapture) {
                $this->failNextCapture = false;

                return [json_encode(['error' => ['type' => 'api_error', 'message' => 'try again']]), 500, []];
            }

            return [json_encode(['id' => $m[1], 'object' => 'payment_intent', 'status' => $m[2] === 'capture' ? 'succeeded' : 'canceled']), 200, []];
        }

        return [json_encode(['error' => ['type' => 'invalid_request_error', 'message' => "no fake for {$path}"]]), 404, []];
    }

    /** @return list<array> the requests to paths that match $pattern */
    public function to(string $pattern): array
    {
        return array_values(array_filter($this->requests, fn ($r) => preg_match($pattern, $r['path']) === 1));
    }

    /** The value of a request header, as stripe-php sent it ("Name: value"). */
    public static function header(array $request, string $name): ?string
    {
        foreach ($request['headers'] as $line) {
            [$k, $v] = array_map('trim', explode(':', $line, 2)) + [1 => ''];
            if (strcasecmp($k, $name) === 0) {
                return $v;
            }
        }

        return null;
    }
}
