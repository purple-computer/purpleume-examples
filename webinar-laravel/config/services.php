<?php

return [

    /*
    |--------------------------------------------------------------------------
    | purpleUMe
    |--------------------------------------------------------------------------
    |
    | The API key secret (pum_sk_...) signs connection tokens and calls the
    | REST API. The webhook signing secret (whsec_...) is optional; see the
    | README. Both stay on the server: never put them in the page or in Vite
    | variables (VITE_...), which end up in the browser's code.
    |
    */

    'purpleume' => [
        'api_secret' => env('PURPLEUME_API_SECRET'),
        'webhook_secret' => env('PURPLEUME_WEBHOOK_SECRET'),
    ],

    /*
    | The webinar's room, and the presenters' passcode (at least 12
    | characters), which stands in for your sign-in.
    */

    'webinar' => [
        'room' => env('WEBINAR_ROOM', 'webinar'),
        'presenter_passcode' => env('PRESENTER_PASSCODE'),
    ],

];
