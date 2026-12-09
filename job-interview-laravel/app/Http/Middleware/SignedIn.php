<?php

namespace App\Http\Middleware;

use App\Services\Keys;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Interviewers only: puts the signed-in interviewer in the request attribute
 * "interviewer". API routes answer 401 without the cookie; pages go back to
 * the sign-in form.
 */
class SignedIn
{
    public function __construct(private Keys $keys)
    {
    }

    public function handle(Request $request, Closure $next): Response
    {
        $interviewer = $this->keys->interviewerOf($request);
        if ($interviewer === null) {
            return $request->is('api/*') ? response()->json(['error' => 'sign in first'], 401) : redirect('/');
        }
        $request->attributes->set('interviewer', $interviewer);

        return $next($request);
    }
}
