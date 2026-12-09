<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Dating app video call</title>
    @vite(['resources/css/app.css', 'resources/js/app.js'])
</head>
<body>
<main>
    <header>
        <h1>Dating app video call</h1>
        <form method="post" action="/sign-out">Signed in as {{ $name }} <button>Sign out</button></form>
    </header>

    <p class="note" id="note" role="status"></p>

    {{-- The phone: one of these sections is shown at a time (resources/js/app.js). --}}
    <section id="idle">
        <h2>Your matches</h2>
        <ul class="matches">
            @foreach ($matches as $id => $matchName)
                <li>{{ $matchName }} <button type="button" data-call="{{ $id }}" data-name="{{ $matchName }}">Video call</button></li>
            @endforeach
        </ul>
    </section>

    <section id="incoming" class="ringing" hidden>
        <p><b class="peer"></b> is calling you</p>
        <button type="button" id="accept" class="accept">Accept</button>
        <button type="button" id="decline" class="danger">Decline</button>
    </section>

    <section id="outgoing" class="ringing" hidden>
        <p>Calling <b class="peer"></b>...</p>
        <button type="button" id="cancel" class="danger">Cancel</button>
    </section>

    <section id="call" hidden>
        <p class="status" id="status" role="status"></p>
        <p class="notice" id="paused" role="status" hidden>Moderation is paused, so video in this call is not being checked right now.</p>
        <p class="notice" id="server-muted" role="status" hidden></p>
        <p class="error" id="device-error" role="alert" hidden></p>
        <div class="stage">
            <figure class="remote">
                <video id="remote-video" playsinline muted hidden></video>
                <audio id="remote-audio"></audio>
                <p class="center" id="remote-off" hidden></p>
                <p class="concealed" id="remote-flag" hidden>Video hidden by moderation</p>
                <figcaption class="peer"></figcaption>
            </figure>
            <figure class="self">
                <video id="local-video" playsinline muted hidden></video>
                <p class="center" id="local-off">Camera off</p>
                <p class="concealed" id="local-flag" hidden>Your video is hidden by moderation</p>
            </figure>
        </div>
        <div class="controls">
            <button type="button" id="mute">Mute</button>
            <button type="button" id="camera">Camera off</button>
            {{-- Some browsers do not play sound until the user clicks something. --}}
            <button type="button" id="play" hidden>Turn on the sound</button>
            <button type="button" id="hang-up" class="danger">Hang up</button>
            <button type="button" id="report">Report</button>
            <span id="confirm-report" hidden>
                Report <span class="peer"></span> and end the call?
                <button type="button" id="report-yes" class="danger">Report</button>
                <button type="button" id="report-no">Cancel</button>
            </span>
        </div>
    </section>
</main>
</body>
</html>
