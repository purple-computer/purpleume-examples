<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Reading</title>
    @vite(['resources/css/app.css', 'resources/js/reading.js'])
</head>
{{-- The reading id is in the address; the server checks the cookie on every request. --}}
<body data-reading="{{ $id }}" data-role="{{ $role }}">
<main>
    <h1>Reading</h1>
    <p role="alert" id="error" hidden></p>
    <p id="loading">Loading...</p>

    <dl class="booking" id="booking" hidden>
        <dt data-for="reader">Client</dt>
        <dd data-for="reader" id="client-name"></dd>
        <dt>Price</dt>
        <dd id="price"></dd>
        <dt>Status</dt>
        <dd role="status" id="status"></dd>
        <dt data-for="paid">Together</dt>
        <dd data-for="paid" data-testid="together" id="together"></dd>
    </dl>

    <p id="back-to-payment" hidden>Closed the payment page? <a href="#">Go back to the payment</a>.</p>
    <p class="note" id="note" hidden></p>

    <p class="controls" id="before" hidden>
        <button type="button" id="join">Join the reading</button>
        <button type="button" id="cancel">Cancel the reading</button>
    </p>

    <section id="call" hidden>
        <div class="controls">
            <button type="button" id="end">End the reading</button>
            {{-- Some browsers do not play sound until the user clicks something. --}}
            <button type="button" id="play" hidden>Play sound</button>
            <span id="call-state"></span>
        </div>
        <p role="status" class="paused" id="paused" hidden>
            Moderation is paused, so video in this call is not being checked right now.
        </p>
        <div class="stage">
            <figure id="peer">
                <video playsinline muted hidden></video>
                <div class="no-video"></div>
                <audio></audio>
                <figcaption><span class="label"></span><span class="flag"></span></figcaption>
            </figure>
            <figure id="you">
                <video playsinline muted hidden></video>
                <div class="no-video"></div>
                <figcaption><span class="label">You</span><span class="flag"></span></figcaption>
            </figure>
        </div>
    </section>

    <p class="footer" data-for="reader"><a href="/reader">All readings</a></p>
</main>
</body>
</html>
