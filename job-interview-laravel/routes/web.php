<?php

use Illuminate\Support\Facades\Route;

// Sign-in, scheduling and the list.
Route::view('/', 'home');

// The interviewers' pages need the session cookie.
Route::middleware('signed-in')->group(function () {
    Route::view('/interview/{id}', 'interview');
    Route::view('/interview/{id}/summary', 'summary');
});

// The candidate's page. The key is after # in the link: the browser keeps it.
Route::view('/i/{id}', 'candidate');
