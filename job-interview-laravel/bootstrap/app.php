<?php

use App\Http\Middleware\SignedIn;
use Illuminate\Cookie\Middleware\AddQueuedCookiesToResponse;
use Illuminate\Cookie\Middleware\EncryptCookies;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Foundation\Http\Middleware\ConvertEmptyStringsToNull;
use Illuminate\Foundation\Http\Middleware\PreventRequestForgery;
use Illuminate\Foundation\Http\Middleware\TrimStrings;
use Illuminate\Http\Request;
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
        // No sessions and no database: an interviewer is a cookie signed with
        // a key derived from the API key secret (see App\Services\Keys), and
        // the interviews live in Laravel's cache. The pages need none of the
        // session middleware, so the application runs without an APP_KEY.
        $middleware->web(remove: [
            EncryptCookies::class,
            AddQueuedCookiesToResponse::class,
            StartSession::class,
            ShareErrorsFromSession::class,
            PreventRequestForgery::class,
        ]);
        // Notes and passcodes are kept as typed: no trimming, and an empty
        // note stays an empty string.
        $middleware->remove([TrimStrings::class, ConvertEmptyStringsToNull::class]);

        $middleware->alias(['signed-in' => SignedIn::class]);

        // Render and Railway put a proxy in front of the application, which
        // sets X-Forwarded-For and X-Forwarded-Proto (so that the cookie is
        // marked Secure). Behind your own proxy, list its address here.
        $middleware->trustProxies(at: '*');
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );
    })->create();
