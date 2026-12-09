<?php

use App\Http\Middleware\WidgetOrigin;

// CORS for the widget's routes, answered by Laravel's HandleCors middleware:
// the sites in ALLOWED_ORIGINS may call /api/visitor/*. The "widget" route
// middleware refuses every other site with 403.
return [
    'paths' => ['api/visitor/*'],
    'allowed_methods' => ['POST'],
    'allowed_origins' => WidgetOrigin::parse((string) env('ALLOWED_ORIGINS', '')),
    'allowed_origins_patterns' => [],
    'allowed_headers' => ['Content-Type'],
    'exposed_headers' => [],
    'max_age' => 600,
    'supports_credentials' => false,
];
