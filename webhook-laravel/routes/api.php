<?php

use App\Http\Controllers\PurpleumeWebhookController;
use App\Http\Middleware\VerifyPurpleumeSignature;
use Illuminate\Support\Facades\Route;

// POST /api/webhooks/purpleume. Routes in api.php have no session and no CSRF
// check: purpleUMe has no CSRF token, and the signature decides what is trusted.
Route::post('/webhooks/purpleume', PurpleumeWebhookController::class)
    ->middleware(VerifyPurpleumeSignature::class);
