<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Your video interview</title>
  @vite(['resources/css/app.css', 'resources/js/candidate.js'])
</head>
<body>
  <main>
    <h1>Your video interview</h1>
    <p id="no-key" hidden>Open the link exactly as you received it.</p>
    <section id="before" hidden>
      <video id="preview" class="preview mirror" autoplay playsinline muted></video>
      <p role="status" id="status"></p>
      <p class="notice">
        The interviewers may record this interview only if you agree. While it is recorded, you see <strong>Recording</strong> on your screen. Their notes and scores are private to them.
      </p>
      <label style="flex-direction: row; gap: 0.5rem"><input id="consent" type="checkbox"> I agree to this interview being recorded</label>
      <p><button id="join">Join the interview</button></p>
    </section>
    <section id="call" hidden>
      <p class="controls">
        <button id="leave">Leave</button>
        <button id="mute">Mute</button>
        <button id="play" hidden>Play sound</button>
        <span class="recording" id="rec-badge" hidden>Recording</span>
      </p>
      <div class="tiles" id="tiles"></div>
    </section>
  </main>
</body>
</html>
