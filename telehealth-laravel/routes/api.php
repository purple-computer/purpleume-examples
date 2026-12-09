<?php

use App\Http\Controllers\ClinicController;
use App\Http\Controllers\PatientController;
use App\Http\Controllers\PurpleumeWebhookController;
use Illuminate\Support\Facades\Route;

// Under /api, without sessions or CSRF tokens: the clinician is a cookie
// signed with CLINICIAN_PASSCODE, the patient a cookie from their link. Both
// cookies are SameSite=Lax, so other sites cannot post to these routes.

Route::post('/webhooks/purpleume', PurpleumeWebhookController::class);

Route::middleware('throttle:api')->group(function () {
    // The clinic.
    Route::get('/clinic/session', [ClinicController::class, 'session']);
    Route::post('/clinic/session', [ClinicController::class, 'signIn'])->middleware('throttle:sign-in');
    Route::delete('/clinic/session', [ClinicController::class, 'signOut']);
    Route::middleware('clinician')->prefix('clinic/visits')->group(function () {
        Route::get('/', [ClinicController::class, 'index']);
        Route::post('/', [ClinicController::class, 'store']);
        Route::post('/{id}/admit', [ClinicController::class, 'admit']);
        Route::post('/{id}/token', [ClinicController::class, 'token']);
        Route::post('/{id}/end', [ClinicController::class, 'end']);
    });

    // The patient.
    Route::get('/visit', [PatientController::class, 'show']);
    Route::post('/visit/wait', [PatientController::class, 'wait']);
    Route::post('/visit/leave', [PatientController::class, 'leave']);
    Route::post('/visit/token', [PatientController::class, 'token']);
});
