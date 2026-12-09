<?php

use App\Http\Middleware\IdentifyViewer;
use App\Http\Middleware\RequireHost;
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
        // No sessions and no database: a viewer is a random id in a cookie,
        // the host a cookie signed with a key derived from the API key secret
        // and HOST_PASSCODE (see HostSession), and the stage lives in the
        // cache. The pages need none of the session middleware, so the
        // application runs without an APP_KEY.
        $middleware->web(remove: [
            EncryptCookies::class,
            AddQueuedCookiesToResponse::class,
            StartSession::class,
            ShareErrorsFromSession::class,
            PreventRequestForgery::class,
        ]);

        $middleware->alias(['viewer' => IdentifyViewer::class, 'host' => RequireHost::class]);
        // The rate limits count per viewer, so the viewer is known first.
        $middleware->prependToPriorityList(before: ThrottleRequests::class, prepend: IdentifyViewer::class);

        // Render and Railway put a proxy in front of the application, which
        // sets X-Forwarded-For and X-Forwarded-Proto. The application is
        // reachable only through it. Behind your own proxy, list its address
        // here instead of '*'.
        $middleware->trustProxies(at: '*');
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );
    })->create();
