<?php

use App\Http\Controllers\PatientController;
use Illuminate\Support\Facades\Route;

Route::view('/', 'home');
// The clinician's page: sign in, create visits, the lobby, Admit, the visit.
Route::view('/clinic', 'clinic');
// The patient's link, then their page: device check, waiting room, the visit.
Route::get('/v/{key}', [PatientController::class, 'open'])->middleware('throttle:link');
Route::view('/visit', 'visit');
