<?php

namespace App\Http\Middleware;

use App\Services\ConsultantSession;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** The consultant's routes: only with the consultant's cookie. */
class RequireConsultant
{
    public function __construct(private ConsultantSession $consultant)
    {
    }

    public function handle(Request $request, Closure $next): Response
    {
        if (! $this->consultant->check($request)) {
            return response()->json(['error' => 'sign in first'], 401);
        }

        return $next($request);
    }
}
