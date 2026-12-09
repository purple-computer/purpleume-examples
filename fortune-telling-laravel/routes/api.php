<?php

use App\Http\Controllers\PurpleumeWebhookController;
use App\Http\Controllers\ReaderController;
use App\Http\Controllers\ReadingController;
use App\Http\Controllers\StatusController;
use App\Http\Controllers\StripeWebhookController;
use App\Http\Controllers\SweepController;
use Illuminate\Support\Facades\Route;

// Under /api, without sessions or CSRF tokens: the client is a cookie (see
// IdentifyClient), the reader a cookie signed with the passcode (see
// ReaderSession), and the webhooks are checked by their signatures.
Route::get('/status', StatusController::class)->middleware('throttle:status');

Route::post('/readings', [ReadingController::class, 'store'])->middleware(['client:create', 'throttle:start']);
Route::middleware(['client'])->group(function () {
    Route::get('/readings/{id}', [ReadingController::class, 'show'])->middleware('throttle:status');
    Route::post('/readings/{id}/token', [ReadingController::class, 'token'])->middleware('throttle:token');
    Route::post('/readings/{id}/end', [ReadingController::class, 'end'])->middleware('throttle:token');
});

Route::get('/reader/session', [ReaderController::class, 'session']);
Route::post('/reader/session', [ReaderController::class, 'signIn'])->middleware('throttle:sign-in');
Route::delete('/reader/session', [ReaderController::class, 'signOut']);
Route::post('/reader/availability', [ReaderController::class, 'availability'])->middleware('throttle:status');
Route::get('/reader/readings', [ReaderController::class, 'readings'])->middleware('throttle:status');

Route::post('/webhooks/purpleume', PurpleumeWebhookController::class);
Route::post('/webhooks/stripe', StripeWebhookController::class);
Route::get('/cron/sweep', SweepController::class)->middleware('throttle:cron');
