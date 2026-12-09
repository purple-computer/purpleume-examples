<?php

use App\Http\Controllers\ShowController;
use Illuminate\Support\Facades\Route;

// Under /api, without sessions or CSRF tokens: the visitor is a signed cookie
// (SameSite=Lax, so other sites cannot post with it).
Route::post('/join', [ShowController::class, 'join']);
Route::post('/token', [ShowController::class, 'token']);
Route::get('/show', [ShowController::class, 'current']);
Route::post('/show', [ShowController::class, 'show']);
Route::post('/buy', [ShowController::class, 'buy']);
