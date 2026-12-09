<?php

use App\Http\Controllers\FanController;
use App\Http\Controllers\HostController;
use Illuminate\Support\Facades\Route;

// Under /api, without sessions or CSRF tokens: the fan is the ticket code in a
// cookie, the talent and the staff a cookie signed with HOST_PASSCODE. Both
// cookies are SameSite=Lax, so other sites cannot post to these routes.

// The fans.
Route::post('/redeem', [FanController::class, 'redeem'])->middleware('throttle:redeem');
Route::get('/turn', [FanController::class, 'turn']);
Route::post('/token', [FanController::class, 'token']);

// The talent and the staff.
Route::post('/host', [HostController::class, 'signIn'])->middleware('throttle:sign-in');
Route::middleware('host')->prefix('host')->group(function () {
    Route::post('/token', [HostController::class, 'token']);
    Route::get('/state', [HostController::class, 'state']);
    Route::get('/tickets', [HostController::class, 'tickets']);
    Route::post('/tickets', [HostController::class, 'issue']);
    Route::post('/control', [HostController::class, 'control']);
});
