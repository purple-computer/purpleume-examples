<x-layout title="Your consultation" script="resources/js/booking.js">
    {{-- The page asks the server as this role: the server checks the cookie for it. --}}
    <div id="page" data-role="{{ $role }}"></div>
    <p id="error" role="alert"></p>
    <dl id="booking" class="booking" hidden>
        <dt>When</dt><dd id="when"></dd>
        <dt class="consultant-only">Client</dt><dd class="consultant-only" id="client"></dd>
        <dt>Status</dt><dd id="status" role="status"></dd>
    </dl>
    <p id="checkout" hidden>Closed the payment page? <a id="checkout-link">Go back to the payment</a>.</p>
    <p id="note" class="note"></p>
    <button type="button" id="join" hidden>Join the consultation</button>
    <div id="call" hidden>
        <div class="controls">
            <button type="button" id="leave">Leave</button>
            {{-- Some browsers do not play sound until the user clicks something. --}}
            <button type="button" id="sound" hidden>Play sound</button>
            <span id="call-status"></span>
        </div>
        <p id="paused" class="paused" role="status" hidden>Moderation is paused, so video in this call is not being checked right now.</p>
        <div class="stage">
            <figure id="peer"><div class="no-video"></div><figcaption></figcaption></figure>
            <figure id="self"><div class="no-video"></div><figcaption>You</figcaption></figure>
        </div>
    </div>
</x-layout>
