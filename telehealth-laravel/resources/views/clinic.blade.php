<x-layout title="Clinic" script="resources/js/clinic.js">
    <p id="note" class="note" role="status"></p>

    {{-- A mock sign-in with one passcode (CLINICIAN_PASSCODE). Use your real sign-in instead. --}}
    <form id="sign-in" hidden>
        <label>Passcode <input id="passcode" type="password" autocomplete="current-password" required></label>
        <button>Sign in</button>
    </form>

    <section id="lobby" hidden>
        <form id="new-visit">
            <label>Patient's name <input id="patient-name" maxlength="60" required></label>
            <button>Create a visit</button>
        </form>
        <p id="new-link" hidden>Send this link to the patient: <span class="link" data-testid="link"></span></p>
        <h2>Visits</h2>
        <table>
            <thead><tr><th>Patient</th><th>State</th><th>Started</th><th>Ended</th><th></th></tr></thead>
            <tbody id="visits"></tbody>
        </table>
        <p><button type="button" id="sign-out">Sign out</button></p>
    </section>

    @include('call', ['leave' => 'end', 'leaveLabel' => 'End visit'])
</x-layout>
