<?php

namespace App\Http\Controllers;

use App\Services\Attendance;
use App\Services\People;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\View\View;

/** The join form, the webinar page, the presenters' sign-in and the attendance page. */
class PageController extends Controller
{
    public function __construct(private People $people)
    {
    }

    public function home(Request $request): View
    {
        $person = $this->people->of($request);

        return $person === null ? view('join') : view('webinar', ['person' => $person]);
    }

    public function presenter(): View
    {
        return view('presenter');
    }

    /** Who came and for how long, from the webhook. Presenters only. */
    public function attendance(Request $request, Attendance $attendance): View|RedirectResponse
    {
        if (($this->people->of($request)['role'] ?? null) !== 'presenter') {
            return redirect('/presenter');
        }

        return view('attendance', ['attendees' => $attendance->summary(), 'room' => config('services.webinar.room')]);
    }
}
