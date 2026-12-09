<?php

return [

    /*
    |--------------------------------------------------------------------------
    | purpleUMe
    |--------------------------------------------------------------------------
    |
    | The API key secret (pum_sk_...) signs connection tokens. It stays on the
    | server: never put it in the page or in Vite variables (VITE_...), which
    | end up in the browser's code.
    |
    */

    'purpleume' => [
        'api_secret' => env('PURPLEUME_API_SECRET'),
    ],

    /*
    | The tutors' passcode, at least 12 characters. It stands in for your
    | sign-in.
    */

    'tutoring' => [
        'passcode' => env('TUTOR_PASSCODE'),
    ],

];
