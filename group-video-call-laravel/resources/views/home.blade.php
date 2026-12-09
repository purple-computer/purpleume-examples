<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Meetings</title>
  @vite(['resources/css/app.css', 'resources/js/home.js'])
</head>
<body>
  <main>
    <h1>Meetings</h1>
    {{-- In your app this is a button for signed-in users; here the host passcode stands in for the sign-in. --}}
    <form id="create-form" aria-label="New meeting">
      <label>Host passcode <input id="passcode" type="password" required></label>
      <button id="create">New meeting</button>
    </form>
    <section id="result" aria-label="Your meeting" hidden>
      <p>Send this link to the people you want in the meeting:</p>
      <p><a id="meeting-link" href="#"></a></p>
      <p><a id="open" class="button" href="#">Open the meeting</a></p>
    </section>
    <p id="note" role="alert"></p>
  </main>
</body>
</html>
