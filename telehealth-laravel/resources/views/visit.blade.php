<x-layout title="Your video visit" script="resources/js/visit.js">
    <p id="note" class="note" role="status"></p>

    <section id="check" hidden>
        <p>Hello <strong id="patient-name"></strong>. Check your camera and microphone, then go to the waiting room. The clinician lets you in.</p>
        <div class="preview"><video id="preview" autoplay muted playsinline></video></div>
        <p id="network" class="note"></p>
        <button type="button" id="ready">Go to the waiting room</button>
    </section>

    <section id="waiting" hidden>
        <p class="notice" role="status">You are in the waiting room. Keep this page open: the visit starts as soon as the clinician lets you in.</p>
        <button type="button" id="leave-waiting">Leave the waiting room</button>
    </section>

    @include('call', ['leave' => 'leave', 'leaveLabel' => 'Leave'])
</x-layout>
