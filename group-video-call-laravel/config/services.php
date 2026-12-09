<?php

return [

    /*
    |--------------------------------------------------------------------------
    | purpleUMe
    |--------------------------------------------------------------------------
    |
    | The API key secret (pum_sk_...) signs connection tokens, meeting ids and
    | the attendee cookie. It stays on the server: never put it in the page or
    | in Vite variables (VITE_...), which end up in the browser's code.
    |
    */

    'purpleume' => [
        'api_secret' => env('PURPLEUME_API_SECRET'),
    ],

    /*
    | The passcode that creates meeting links, at least 12 characters. It
    | stands in for your sign-in.
    */

    'host' => [
        'passcode' => env('HOST_PASSCODE'),
    ],

];
