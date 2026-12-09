<?php

return [

    /*
    |--------------------------------------------------------------------------
    | purpleUMe
    |--------------------------------------------------------------------------
    |
    | The API key secret (pum_sk_...) signs connection tokens and calls the
    | REST API. It stays on the server: never put it in widget.js, a page or
    | Vite variables (VITE_...), which end up in the browser's code.
    |
    */

    'purpleume' => [
        'api_secret' => env('PURPLEUME_API_SECRET'),
    ],

    /*
    | The passcode of the agent console (/agent), at least 12 characters, and
    | the sites that may embed the widget (comma-separated origins). This
    | server's own pages are always allowed.
    */

    'widget' => [
        'agent_passcode' => env('AGENT_PASSCODE'),
        'allowed_origins' => env('ALLOWED_ORIGINS', ''),
    ],

];
