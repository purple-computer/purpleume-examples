<?php

namespace App\Http\Controllers;

use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Vite;

/** The files other sites load: the widget and the browser SDK. */
class WidgetController extends Controller
{
    /** GET /widget.js: the widget, a plain script with no build step (resources/widget/widget.js). */
    public function widget(): Response
    {
        return response(file_get_contents(resource_path('widget/widget.js')), 200, [
            'Content-Type' => 'text/javascript; charset=utf-8',
            'Access-Control-Allow-Origin' => '*',
            'Cache-Control' => 'public, max-age=300',
        ]);
    }

    /**
     * GET /widget/rtc.js: the browser SDK, built by Vite (resources/js/rtc.js).
     * The widget imports it only when the visitor starts a call. The build
     * gives the file a new name for every version, so this redirects to it.
     */
    public function sdk(): RedirectResponse
    {
        return redirect(Vite::asset('resources/js/rtc.js'))->withHeaders([
            'Access-Control-Allow-Origin' => '*',
            'Cache-Control' => 'public, max-age=300',
        ]);
    }
}
