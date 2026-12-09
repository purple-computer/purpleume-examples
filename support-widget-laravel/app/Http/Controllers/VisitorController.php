<?php

namespace App\Http\Controllers;

use App\Services\CallTokens;
use App\Services\Tickets;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

/**
 * The widget's routes, behind the "widget" middleware (allowed sites only).
 * The visitor has no account: the widget holds a ticket id and a random key.
 */
class VisitorController extends Controller
{
    public function __construct(private Tickets $tickets)
    {
    }

    /** POST /api/visitor/call {"name", "page"}: into the queue. */
    public function call(Request $request): JsonResponse
    {
        $origin = (string) $request->headers->get('Origin');
        $created = $this->tickets->create(
            self::clean($request->input('name'), 40) ?: 'Visitor',
            self::cleanPage($request->input('page'), $origin),
            $origin,
        );
        if ($created === null) {
            return response()->json(['error' => 'every agent is busy, try again in a few minutes'], 503);
        }
        [$ticket, $key] = $created;
        Log::info('visitor waiting', ['room' => Tickets::roomOf($ticket['id']), 'site' => $origin]);

        return response()->json(['ticket' => $ticket['id'], 'key' => $key]);
    }

    /**
     * POST /api/visitor/wait {"ticket", "key"}: the widget asks every two
     * seconds. Once an agent has answered, the answer carries the visitor's
     * token; the SDK asks here again (getToken) when it reconnects.
     */
    public function wait(Request $request, CallTokens $tokens): JsonResponse
    {
        $t = $this->tickets->forVisitor($request->input('ticket'), $request->input('key'));
        if ($t === null || $t['state'] === 'ended') {
            return response()->json(['status' => 'ended'], $t === null ? 404 : 200);
        }
        if ($t['state'] === 'waiting') {
            $position = array_search($t['id'], array_column($this->tickets->waiting(), 'id'), true);

            return response()->json(['status' => 'waiting', 'position' => $position === false ? 1 : $position + 1]);
        }

        return response()->json([
            'status' => 'accepted',
            'token' => $tokens->mint($t, "visitor-{$t['id']}", $t['name'], agent: false),
            'agentName' => $t['agentName'],
        ]);
    }

    /** POST /api/visitor/end {"ticket", "key"}: out of the queue, or hang up. */
    public function end(Request $request, AgentController $agents): JsonResponse
    {
        $t = $this->tickets->forVisitor($request->input('ticket'), $request->input('key'));
        if ($t !== null) {
            $agents->endCall($t['id']);
        }

        return response()->json(['status' => 'ended']);
    }

    /** Trims, drops control characters, and cuts to $max characters. */
    public static function clean(mixed $value, int $max): string
    {
        return is_string($value) ? mb_substr(trim((string) preg_replace('/[\x00-\x1f\x7f]/u', ' ', $value)), 0, $max) : '';
    }

    /** The page the visitor was on, when it is an http(s) URL of the calling site. */
    public static function cleanPage(mixed $value, string $origin): string
    {
        if (! is_string($value) || ! ($p = parse_url($value)) || ! isset($p['scheme'], $p['host'])) {
            return '';
        }
        $pageOrigin = "{$p['scheme']}://{$p['host']}".(isset($p['port']) ? ":{$p['port']}" : '');

        return $pageOrigin === $origin ? self::clean($value, 300) : '';
    }
}
