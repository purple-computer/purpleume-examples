<?php

use App\Http\Controllers\SessionController;
use Illuminate\Support\Facades\Route;

Route::get('/', [SessionController::class, 'show']);
Route::post('/sign-in', [SessionController::class, 'store']);
Route::post('/sign-out', [SessionController::class, 'destroy']);
