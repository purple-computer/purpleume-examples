<?php

namespace App\Http\Middleware;

use App\Services\AgentSession;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** The console's routes: only with the agent's cookie, and only from this server's own pages. */
class RequireAgent
{
    public function __construct(private AgentSession $agents)
    {
    }

    public function handle(Request $request, Closure $next): Response
    {
        $origin = $request->headers->get('Origin');
        if ($origin !== null && $origin !== $request->getSchemeAndHttpHost()) {
            return response()->json(['error' => 'wrong origin'], 403);
        }
        $agent = $this->agents->agent($request);
        if ($agent === null) {
            return response()->json(['error' => 'sign in first'], 401);
        }
        $request->attributes->set('agent', $agent);

        return $next($request);
    }
}
