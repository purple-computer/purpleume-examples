<?php

declare(strict_types=1);

namespace Tests;

use Purpleume\Http\Request;
use Purpleume\Http\Response;
use Purpleume\Http\Transport;

/** Stands in for purpleUMe's REST API: records each request and answers with the next response. */
final class FakeTransport implements Transport
{
    /** @var list<Request> */
    public array $requests = [];

    /** @param list<Response|\Throwable> $responses a Throwable is thrown, as when the network fails */
    public function __construct(private array $responses = [])
    {
    }

    public function send(Request $request): Response
    {
        $this->requests[] = $request;

        $next = array_shift($this->responses) ?? new Response(204);
        if ($next instanceof \Throwable) {
            throw $next;
        }

        return $next;
    }
}
