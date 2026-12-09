<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Live stage</title>
  @vite(['resources/css/app.css', 'resources/js/watch.js'])
</head>
<body>
  <h1>Live stage</h1>
  <p class="note">Watch the broadcast. Raise your hand and the host can bring you on stage, on camera.</p>

  <form id="join" class="join">
    <label>Your name, shown if you go on stage <input id="name" maxlength="40" placeholder="Guest"></label>
    <button>Watch</button>
  </form>

  <p id="status" class="status" role="status"></p>

  <div class="controls">
    <button id="raise" hidden>Raise hand</button>
    <button id="lower" hidden>Lower hand</button>
    <button id="leave-stage" hidden>Leave the stage</button>
    {{-- Some browsers do not play sound until the user clicks something. --}}
    <button id="sound" hidden>Play sound</button>
  </div>

  <div id="grid"></div>

</body>
</html>
