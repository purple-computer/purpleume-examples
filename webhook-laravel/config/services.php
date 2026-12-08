<?php

return [

    /*
    | purpleUMe. The webhook signing secret (whsec_...) verifies deliveries.
    | The API key secret (pum_sk_...) is optional: php artisan
    | purpleume:catch-up uses it to read GET /v1/events. Both stay on the
    | server, in the environment.
    */

    'purpleume' => [
        'webhook_secret' => env('PURPLEUME_WEBHOOK_SECRET'),
        'api_secret' => env('PURPLEUME_API_SECRET'),
    ],

];
