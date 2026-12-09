<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Video reading</title>
    @vite(['resources/css/app.css', 'resources/js/home.js'])
</head>
<body>
<main>
    <h1>Video reading</h1>
    <p role="alert" id="error" hidden></p>
    <p id="loading">Loading...</p>
    <section id="offer" hidden>
        <p>
            <span id="price"></span> a minute. You choose the longest the reading may last; Stripe holds that amount on your card,
            and after the reading you are charged only for the minutes you and the reader were both in the call. The first 30 seconds are free.
        </p>
        <p class="note" id="away" hidden>The reader is not available right now. This page checks again every few seconds.</p>
        <form id="book">
            <label>Your name <input name="name" maxlength="60" required></label>
            <label>Up to <select name="minutes"></select></label>
            <button>Continue to payment</button>
        </form>
    </section>
    <p class="footer"><a href="/reader">Reader sign-in</a></p>
</main>
</body>
</html>
