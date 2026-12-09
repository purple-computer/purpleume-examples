<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Reader</title>
    @vite(['resources/css/app.css', 'resources/js/reader.js'])
</head>
<body>
<main>
    <h1>Reader</h1>
    <p role="alert" id="error" hidden></p>

    {{-- A mock sign-in with one passcode (CONSULTANT_PASSCODE). Use your real sign-in instead. --}}
    <form id="sign-in" hidden>
        <label>Passcode <input type="password" name="passcode" autocomplete="current-password"></label>
        <button>Sign in</button>
    </form>

    <section id="desk" hidden>
        <p><label><input type="checkbox" id="available"> Available for new readings</label></p>
        <h2>Paid and waiting</h2>
        <p id="nobody">Nobody is waiting.</p>
        <ul class="slots" id="waiting"></ul>
        <h2>Earlier</h2>
        <p id="none">None yet.</p>
        <ul class="slots" id="done"></ul>
        <p class="footer"><button type="button" id="sign-out">Sign out</button></p>
    </section>
</main>
</body>
</html>
