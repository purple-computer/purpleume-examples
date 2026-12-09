<?php

use App\Http\Controllers\PurpleumeWebhookController;
use App\Http\Controllers\SessionController;
use App\Http\Controllers\StageController;
use Illuminate\Support\Facades\Route;

// Under /api, without sessions or CSRF tokens: the cookies are SameSite=Lax,
// so another site's page cannot post with them.
Route::middleware('throttle:api')->group(function () {
    Route::post('/attendee', [SessionController::class, 'join'])->middleware('throttle:join');
    Route::post('/presenter/session', [SessionController::class, 'signIn'])->middleware('throttle:sign-in');
    Route::delete('/presenter/session', [SessionController::class, 'signOut']);

    Route::middleware('person')->group(function () {
        Route::post('/token', [StageController::class, 'token']);
        Route::get('/stage', [StageController::class, 'index']);
        Route::post('/stage', [StageController::class, 'approve']);
        Route::post('/vote', [StageController::class, 'vote']);
    });
});

// purpleUMe's webhook: checked by its signature, not by a cookie.
Route::post('/webhooks/purpleume', PurpleumeWebhookController::class);
