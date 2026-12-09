<?php

namespace App\Http\Controllers;

use App\Services\Meeting;
use App\Services\Ticket;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Cookie;

/** The fan's routes: redeem a ticket, wait for the turn, get the token. */
class FanController extends Controller
{
    /** The fan's page keeps their ticket code in this cookie after they redeem it. */
    public const TICKET_COOKIE = 'fan-meeting-ticket';

    public function __construct(private Meeting $meeting)
    {
    }

    /** POST /api/redeem {"code", "name"}: a ticket joins the queue. */
    public function redeem(Request $request): JsonResponse
    {
        $t = $this->meeting->ticketByCode($request->input('code'));
        if ($t === null) {
            return response()->json(['error' => 'This ticket is not valid.'], 404);
        }
        if ($t->status === 'used') {
            return response()->json(['error' => 'This ticket has been used.'], 410);
        }
        if ($t->status === 'unused') {
            $name = self::cleanText($request->input('name'), 30);
            if ($name === '') {
                return response()->json(['error' => 'type the name the talent will see'], 400);
            }
            $this->meeting->redeem($t, $name);
        }

        // Already queued: the same ticket opened again, on this or another device.
        return response()->json(['ok' => true])->withCookie(Cookie::create(
            self::TICKET_COOKIE,
            $t->code,
            expire: now()->addDay(),
            secure: $request->isSecure(),
            httpOnly: true,
            sameSite: Cookie::SAMESITE_LAX,
        ));
    }

    /** GET /api/turn: the fan's place in the queue, or their turn. Moves the event on. */
    public function turn(Request $request): JsonResponse
    {
        if ($this->ticketOf($request) === null) {
            return response()->json(['error' => 'redeem a ticket first'], 401);
        }
        $this->meeting->tick();
        $t = $this->ticketOf($request);
        $position = array_search($t->id, array_map(fn (Ticket $q) => $q->id, $this->meeting->queued()), true);

        return response()->json([
            'status' => $t->status,
            'name' => $t->name,
            'position' => $position === false ? 0 : $position + 1,
            'turnSeconds' => $t->turnSeconds,
            'endsAt' => $t->endsAt,
            'now' => Meeting::now(),
        ]);
    }

    /** POST /api/token: the fan's token, only while it is their turn. */
    public function token(Request $request): JsonResponse
    {
        $t = $this->ticketOf($request);
        if ($t === null) {
            return response()->json(['error' => 'redeem a ticket first'], 401);
        }
        $token = $this->meeting->fanToken($t);
        if ($token === null) {
            return response()->json(['error' => 'It is not your turn.'], 403);
        }

        return response()->json(['token' => $token]);
    }

    private function ticketOf(Request $request): ?Ticket
    {
        return $this->meeting->ticketByCode($request->cookies->get(self::TICKET_COOKIE));
    }

    /** Text a person typed: one line, no control characters, at most $max characters. */
    private static function cleanText(mixed $value, int $max): string
    {
        if (! is_string($value) || ! mb_check_encoding($value, 'UTF-8')) {
            return '';
        }
        $text = trim((string) preg_replace('/\s+/u', ' ', (string) preg_replace('/[\p{Cc}\p{Cf}]/u', '', $value)));

        return mb_substr($text, 0, $max);
    }
}
