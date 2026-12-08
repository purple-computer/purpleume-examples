<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Random video chat</title>
    @vite(['resources/css/app.css', 'resources/js/app.js'])
</head>
<body>
<main>
    <h1>Random video chat</h1>

    {{-- Replace these rules with your own terms of use and age check. --}}
    <section class="rules" id="rules">
        <p>You will be paired with a random person for a video call. Before you start:</p>
        <ul>
            <li>You must be 18 or older.</li>
            <li>No nudity, sexual content, violence or anything dangerous. Video is checked automatically and flagged video is hidden.</li>
            <li>Press Report if someone breaks the rules. People who are reported or flagged are removed.</li>
        </ul>
        <button type="button" id="agree">I am 18 or older and agree</button>
    </section>

    <section id="chat" hidden>
        <p role="status" class="status"><span id="status">Press Start to meet someone.</span> <span class="note" id="note"></span></p>
        <p role="status" class="paused" id="paused" hidden>
            Moderation is paused, so video in this call is not being checked right now.
        </p>

        <div class="controls">
            <button type="button" id="start">Start</button>
            <button type="button" id="next" hidden>Next</button>
            <button type="button" id="report" hidden>Report</button>
            <button type="button" id="stop" hidden>Stop</button>
            {{-- Some browsers do not play sound until the user clicks something. --}}
            <button type="button" id="play" hidden>Play sound</button>
        </div>

        <div class="stage">
            <figure id="stranger">
                <video playsinline muted hidden></video>
                <div class="no-video"></div>
                <audio></audio>
                <figcaption>Stranger<span class="flag"></span></figcaption>
            </figure>
            <figure id="you">
                <video playsinline muted hidden></video>
                <div class="no-video"></div>
                <figcaption>You<span class="flag"></span></figcaption>
            </figure>
        </div>

        <section class="chat" aria-label="Chat" id="messages" hidden>
            <ol></ol>
            <form>
                <input name="text" maxlength="500" placeholder="Type a message" aria-label="Message" autocomplete="off" disabled>
                <button disabled>Send</button>
            </form>
        </section>
    </section>
</main>
</body>
</html>
