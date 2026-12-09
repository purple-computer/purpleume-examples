<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Meet and greet</title>
    @vite(['resources/css/app.css', 'resources/js/fan.js'])
</head>
<body>
<main>
    <h1>Meet and greet</h1>

    <p role="status" id="loading">Loading...</p>

    {{-- A ticket link is /?code=... The code is not a token: the server looks it up. --}}
    <form id="redeem" hidden>
        <p id="again" hidden>You were called but did not join in time. Your ticket is still good: queue again when you are ready.</p>
        <label>Ticket code <input name="code" required size="38"></label>
        <label>Your name <input name="name" maxlength="30" required></label>
        <button>Join the queue</button>
        <span role="alert" id="redeem-error"></span>
    </form>

    <p role="status" id="waiting" hidden></p>

    <section id="talk" hidden>
        <p class="controls" role="status">
            <span>It is your turn.</span>
            <span id="clock"></span>
            {{-- Some browsers do not play sound until the user clicks something. --}}
            <button type="button" id="play" hidden>Play sound</button>
        </p>
        <p role="alert" id="talk-error"></p>
        <div class="tiles" id="tiles"></div>
    </section>

    <p role="status" id="thanks" hidden></p>
</main>
</body>
</html>
