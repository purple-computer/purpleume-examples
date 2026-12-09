<?php

use App\Http\Controllers\WidgetController;
use Illuminate\Support\Facades\Route;

// A demo page that stands for your customer's site, with the widget on it.
Route::view('/', 'demo');
// The agents' console.
Route::view('/agent', 'agent');
// What other sites load.
Route::get('/widget.js', [WidgetController::class, 'widget']);
Route::get('/widget/rtc.js', [WidgetController::class, 'sdk']);
