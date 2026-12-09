<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Meet and greet: talent</title>
    @vite(['resources/css/app.css', 'resources/js/talent.js'])
</head>
<body>
<main>
    <h1>Meet and greet: talent</h1>

    @if (! $signedIn)
        <form id="sign-in">
            <label>Passcode <input name="passcode" type="password" required></label>
            <button>Sign in</button>
            <span role="alert" id="sign-in-error"></span>
        </form>
    @else
        <section id="console">
            <p class="controls" id="start-row">
                <button type="button" id="start">Start the event</button>
            </p>
            <section id="room" hidden>
                <p class="controls">
                    <span role="status" id="room-state">Connecting...</span>
                    <span id="with"></span>
                    <span id="clock"></span>
                    <button type="button" id="play" hidden>Play sound</button>
                    <button type="button" id="leave">Leave</button>
                </p>
                <div class="tiles" id="tiles"></div>
            </section>
            <p role="alert" id="error"></p>

            <h2>Staff</h2>
            <p class="controls" id="staff">
                <span id="now">Now: nobody</span>
                <button type="button" id="end" hidden>End this turn now</button>
                <button type="button" id="pause">Pause the queue</button>
            </p>
            <p id="queue">Queue (0): <span class="muted">empty</span></p>
            <form id="issue">
                <label>Tickets <input name="count" type="number" min="1" max="50" value="3"></label>
                <label>Seconds per turn <input name="turnSeconds" type="number" min="15" max="600" value="60"></label>
                <button>Issue tickets</button>
            </form>
            <ul class="list" id="tickets"></ul>
        </section>
    @endif
</main>
</body>
</html>
