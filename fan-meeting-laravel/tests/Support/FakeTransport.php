<?php

namespace Tests\Support;

use Purpleume\Http\Request;
use Purpleume\Http\Response;
use Purpleume\Http\Transport;

/**
 * Stands in for purpleUMe's REST API: records each request and answers with
 * the next response. When none is left, a list of participants is an empty
 * page and anything else 204.
 */
class FakeTransport implements Transport
{
    /** @var list<Request> */
    public array $requests = [];

    /** @param list<Response> $responses */
    public function __construct(private array $responses = [])
    {
    }

    public function send(Request $request): Response
    {
        $this->requests[] = $request;
        if ($this->responses !== []) {
            return array_shift($this->responses);
        }
        if ($request->method === 'GET' && str_contains($request->url, '/participants')) {
            return new Response(200, ['content-type' => 'application/json'], '{"data":[],"nextCursor":null}');
        }

        return new Response(204);
    }
}
