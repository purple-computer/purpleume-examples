<?php

namespace App\Http\Controllers;

use App\Services\ClinicianSession;
use App\Services\Visit;
use App\Services\Visits;
use App\Services\VisitTokens;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Purpleume\Exception\ApiException;
use Purpleume\PurpleumeClient;

/** The clinic's routes. All but the session routes are behind the "clinician" middleware. */
class ClinicController extends Controller
{
    public function __construct(
        private Visits $visits,
        private VisitTokens $tokens,
    ) {
    }

    /** GET /api/clinic/session: whether this browser is signed in. */
    public function session(Request $request, ClinicianSession $clinician): JsonResponse
    {
        $clinician->passcode(); // says what to do when CLINICIAN_PASSCODE is missing

        return response()->json(['signedIn' => $clinician->check($request)]);
    }

    /** POST /api/clinic/session {"passcode"}: the mock sign-in. */
    public function signIn(Request $request, ClinicianSession $clinician): JsonResponse
    {
        $cookie = $clinician->signIn($request->input('passcode'), $request);
        if ($cookie === null) {
            return response()->json(['error' => 'wrong passcode'], 401);
        }

        return response()->json(['signedIn' => true])->withCookie($cookie);
    }

    /** DELETE /api/clinic/session */
    public function signOut(ClinicianSession $clinician): JsonResponse
    {
        return response()->json(['signedIn' => false])->withCookie($clinician->signOut());
    }

    /** GET /api/clinic/visits: the lobby, asked every two seconds. */
    public function index(): JsonResponse
    {
        return response()->json(['visits' => array_map(fn (Visit $v) => $v->forClinic(), $this->visits->all())]);
    }

    /** POST /api/clinic/visits {"patientName"}: a new visit, and the link for the patient. */
    public function store(Request $request): JsonResponse
    {
        $valid = $request->validate(['patientName' => ['required', 'string', 'max:60']]);
        [$visit, $key] = $this->visits->create(trim($valid['patientName']));

        return response()->json(['id' => $visit->id, 'link' => url("/v/{$key}")], 201);
    }

    /**
     * POST /api/clinic/visits/{id}/admit: lets the waiting patient in. Their
     * page, which asks every two seconds, sees "admitted" and only then gets
     * a token. The clinician's own token comes in the answer.
     */
    public function admit(string $id): JsonResponse
    {
        $visit = $this->visits->admit($id);
        if (is_string($visit)) {
            return response()->json(['error' => $visit], $visit === 'no such visit' ? 404 : 409);
        }

        return response()->json(['token' => $this->tokens->mint($visit, 'clinician')]);
    }

    /** POST /api/clinic/visits/{id}/token: the clinician's token again (rejoining, reconnecting). */
    public function token(string $id): JsonResponse
    {
        $visit = $this->visits->find($id);
        if ($visit === null) {
            return response()->json(['error' => 'no such visit'], 404);
        }
        if ($visit->state !== 'admitted') {
            return response()->json(['error' => 'This visit is not in progress.'], 409);
        }

        return response()->json(['token' => $this->tokens->mint($visit, 'clinician')]);
    }

    /**
     * POST /api/clinic/visits/{id}/end: the visit is over. The room is closed,
     * which disconnects both sides, and the patient's link stops working.
     */
    public function end(string $id, PurpleumeClient $purpleume): JsonResponse
    {
        $visit = $this->visits->finish($id);
        if ($visit === null) {
            return response()->json(['error' => 'no such visit'], 404);
        }
        try {
            $purpleume->rooms->close($visit->room);
        } catch (ApiException $e) {
            // not_found: nobody is in the room any more.
            if ($e->errorCode !== 'not_found') {
                throw $e;
            }
        }
        Log::info('visit finished', ['visit' => $visit->id, 'room' => $visit->room]);

        return response()->json(['state' => 'finished']);
    }
}
