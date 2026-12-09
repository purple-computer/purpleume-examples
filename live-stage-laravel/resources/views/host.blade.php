<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>Live stage: host</title>
  @vite(['resources/css/app.css', 'resources/js/host.js'])
</head>
<body>
  <h1>Live stage: host</h1>

  <p id="alert" role="alert" hidden></p>
  <form id="sign-in" class="join" hidden>
    <label>Host passcode <input id="passcode" type="password" autocomplete="current-password"></label>
    <button>Sign in</button>
  </form>

  <section id="console" hidden>
    <p id="status" class="status" role="status">Connecting...</p>

    <div class="controls">
      <button id="go-live" hidden>Go live with camera</button>
      <button id="stop-camera" hidden>Stop camera</button>
      <button id="show-whip">Broadcast from OBS</button>
      <button id="sound" hidden>Play sound</button>
      <button id="sign-out">Sign out</button>
    </div>

    <section id="whip" class="whip" aria-label="OBS settings" hidden>
      <p>In OBS, open <b>Settings &gt; Stream</b>, choose the service <b>WHIP</b> and enter these. OBS can connect with this token for <span id="whip-hours"></span> hours.
        Treat it like a password. Stop the camera here first: the page and OBS would both be on stage.</p>
      <label>Server <input id="whip-server" readonly></label>
      <label>Bearer Token <input id="whip-token" type="password" readonly></label>
    </section>

    <div class="host">
      <div id="grid"></div>
      <aside>
        <h2>Raised hands</h2>
        <ul id="hands" class="people"></ul>
        <h2>On stage</h2>
        <ul id="guests" class="people"></ul>
      </aside>
    </div>
  </section>

</body>
</html>
