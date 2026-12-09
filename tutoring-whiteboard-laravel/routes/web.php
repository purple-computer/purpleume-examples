<?php

use App\Http\Controllers\LessonController;
use Illuminate\Support\Facades\Route;

// The tutor: sign in, Open a lesson, and the lesson page.
Route::get('/', [LessonController::class, 'home']);
Route::get('/lessons/{room}', [LessonController::class, 'tutorPage'])->middleware('tutor');
// The student: the link the tutor sent, then the lesson page.
Route::get('/join/{key}', [LessonController::class, 'join'])->middleware('throttle:link');
Route::get('/student/{room}', [LessonController::class, 'studentPage']);
