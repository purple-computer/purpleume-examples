<?php

namespace App\Http\Middleware;

use App\Services\TutorSession;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** The tutors' routes: only with a signed-in tutor's cookie. The tutor goes in the request's attributes. */
class RequireTutor
{
    public function __construct(private TutorSession $session)
    {
    }

    public function handle(Request $request, Closure $next): Response
    {
        $tutor = $this->session->tutor($request);
        if ($tutor === null) {
            return $request->expectsJson()
                ? response()->json(['error' => 'sign in first'], 401)
                : redirect('/');
        }
        $request->attributes->set('tutor', $tutor);

        return $next($request);
    }
}
