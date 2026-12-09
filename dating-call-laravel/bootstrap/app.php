<?php

use App\Http\Middleware\SignedIn;
use Illuminate\Cookie\Middleware\AddQueuedCookiesToResponse;
use Illuminate\Cookie\Middleware\EncryptCookies;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Foundation\Http\Middleware\PreventRequestForgery;
use Illuminate\Http\Request;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Session\Middleware\StartSession;
use Illuminate\View\Middleware\ShareErrorsFromSession;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/healthz',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        // The demo's sign-in is one plain cookie (see SignedIn), so the
        // application needs none of the session middleware and runs without a
        // database or an APP_KEY. The cookie is SameSite=Lax, so other sites
        // cannot post to the API as the user. Your own app keeps its sessions.
        $middleware->web(remove: [
            EncryptCookies::class,
            AddQueuedCookiesToResponse::class,
            StartSession::class,
            ShareErrorsFromSession::class,
            PreventRequestForgery::class,
        ]);

        $middleware->alias(['signed-in' => SignedIn::class]);
        // The rate limits count per user, so the user is known first.
        $middleware->prependToPriorityList(before: ThrottleRequests::class, prepend: SignedIn::class);

        // Render and Railway put a proxy in front of the application, which
        // sets X-Forwarded-For. The application is reachable only through it.
        // Behind your own proxy, list its address here instead of '*'.
        $middleware->trustProxies(at: '*');
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );
    })->create();
