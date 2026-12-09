<?php

namespace App\Http\Controllers;

use App\Services\HostSession;
use App\Services\Meeting;
use App\Services\Ticket;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** The talent's and the staff's routes. All but signIn are behind the "host" middleware. */
class HostController extends Controller
{
    public function __construct(private Meeting $meeting)
    {
    }

    /** POST /api/host {"passcode"}: the sign-in of the talent and the staff. */
    public function signIn(Request $request, HostSession $host): JsonResponse
    {
        $cookie = $host->signIn($request->input('passcode'), $request);
        if ($cookie === null) {
            return response()->json(['error' => 'wrong passcode'], 403);
        }

        return response()->json(['ok' => true])->withCookie($cookie);
    }

    /** POST /api/host/token: the talent's camera and microphone for the whole event. */
    public function token(): JsonResponse
    {
        return response()->json(['token' => $this->meeting->talentToken()]);
    }

    /** GET /api/host/state: the fan in their turn, the queue, and whether it is paused. Moves the event on. */
    public function state(): JsonResponse
    {
        $turn = $this->meeting->tick();
        $fan = fn (Ticket $t) => ['id' => $t->id, 'name' => $t->name, 'status' => $t->status, 'endsAt' => $t->endsAt];

        return response()->json([
            'current' => $turn ? $fan($turn) : null,
            'queued' => array_map($fan, $this->meeting->queued()),
            'paused' => $this->meeting->paused(),
            'now' => Meeting::now(),
        ]);
    }

    /** GET /api/host/tickets: the tickets issued, with their links and status. */
    public function tickets(Request $request): JsonResponse
    {
        return response()->json(['tickets' => array_map(fn (Ticket $t) => [
            'id' => $t->id,
            'link' => $request->getSchemeAndHttpHost().'/?code='.$t->code,
            'status' => $t->status,
            'name' => $t->name,
            'turnSeconds' => $t->turnSeconds,
        ], $this->meeting->tickets())]);
    }

    /** POST /api/host/tickets {"count", "turnSeconds"}: issues tickets. Stands in for your checkout. */
    public function issue(Request $request): JsonResponse
    {
        $valid = $request->validate([
            'count' => ['required', 'integer', 'between:1,50'],
            'turnSeconds' => ['required', 'integer', 'between:15,600'],
        ]);

        return response()->json(['issued' => count($this->meeting->issue((int) $valid['count'], (int) $valid['turnSeconds']))]);
    }

    /** POST /api/host/control {"action"}: pause or resume the queue, or end the current turn now. */
    public function control(Request $request): JsonResponse
    {
        $action = $request->input('action');
        if ($action === 'pause' || $action === 'resume') {
            $this->meeting->pause($action === 'pause');

            return response()->json(['paused' => $action === 'pause']);
        }
        if ($action === 'end') {
            $turn = $this->meeting->endCurrent();

            return $turn ? response()->json(['ended' => $turn->id]) : response()->json(['error' => 'nobody is on a turn'], 404);
        }

        return response()->json(['error' => 'action: pause, resume or end'], 400);
    }
}
