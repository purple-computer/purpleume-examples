<?php

use App\Http\Controllers\BookingController;
use App\Http\Controllers\ConsultantController;
use App\Http\Controllers\StripeWebhookController;
use Illuminate\Support\Facades\Route;

// Under /api, without sessions or CSRF tokens: the consultant is a cookie
// signed with CONSULTANT_PASSCODE, the client a random id in a cookie. Both
// cookies are SameSite=Lax, so other sites cannot post to these routes.

// Stripe's webhook: checked by its signature over the raw body.
Route::post('/webhooks/stripe', StripeWebhookController::class);

Route::middleware('throttle:api')->group(function () {
    // The consultant.
    Route::get('/consultant/session', [ConsultantController::class, 'session']);
    Route::post('/consultant/session', [ConsultantController::class, 'signIn'])->middleware('throttle:sign-in');
    Route::delete('/consultant/session', [ConsultantController::class, 'signOut']);
    Route::middleware('consultant')->prefix('consultant/slots')->group(function () {
        Route::get('/', [ConsultantController::class, 'slots']);
        Route::post('/', [ConsultantController::class, 'addSlot']);
        Route::delete('/{id}', [ConsultantController::class, 'deleteSlot']);
    });

    // The client, and the booking for both sides.
    Route::get('/slots', [BookingController::class, 'slots']);
    Route::post('/bookings', [BookingController::class, 'store'])->middleware('throttle:book');
    Route::get('/bookings/{id}', [BookingController::class, 'show']);
    Route::post('/bookings/{id}/token', [BookingController::class, 'token'])->middleware('throttle:token');
});
