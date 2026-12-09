<?php

return [

    /*
    |--------------------------------------------------------------------------
    | purpleUMe
    |--------------------------------------------------------------------------
    |
    | The API key secret (pum_sk_...) signs connection tokens and calls the
    | REST API; the keys of the session cookie and the candidate's link are
    | derived from it. The webhook signing secret (whsec_...) is optional; see
    | the README. Both stay on the server: never put them in the page or in
    | Vite variables (VITE_...), which end up in the browser's code.
    |
    */

    'purpleume' => [
        'api_secret' => env('PURPLEUME_API_SECRET'),
        'webhook_secret' => env('PURPLEUME_WEBHOOK_SECRET'),
    ],

    /*
    | The passcode interviewers sign in with, 12 or more characters. A
    | stand-in for your sign-in.
    */

    'interviewer' => [
        'passcode' => env('INTERVIEWER_PASSCODE'),
    ],

    /*
    | The Go recorder in recorder/: where it listens, and the secret shared
    | with it (16 or more characters).
    */

    'recorder' => [
        'url' => env('RECORDER_URL'),
        'secret' => env('RECORDER_SECRET'),
    ],

];
