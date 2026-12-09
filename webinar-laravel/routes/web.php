<?php

use App\Http\Controllers\PageController;
use Illuminate\Support\Facades\Route;

// The join form, or the webinar once joined.
Route::get('/', [PageController::class, 'home']);
Route::get('/presenter', [PageController::class, 'presenter']);
Route::get('/attendance', [PageController::class, 'attendance']);
