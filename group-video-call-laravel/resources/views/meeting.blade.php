<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Meeting</title>
  @vite(['resources/css/app.css', 'resources/js/meeting.js'])
</head>
<body>
  <main class="wide">
    {{-- The lobby: name, camera and microphone, with a preview, before joining. --}}
    <form id="lobby" class="lobby" aria-label="Before you join">
      <h1>Join the meeting</h1>
      <video id="preview" autoplay playsinline muted class="mirror"></video>
      <label>Your name <input id="name" maxlength="40" required></label>
      <label>Camera <select id="lobby-camera"><option value="">Default</option></select></label>
      <label>Microphone <select id="lobby-microphone"><option value="">Default</option></select></label>
      <button id="join">Join</button>
    </form>

    <section id="call" hidden>
      <p id="banner" class="banner" role="status" hidden>Connection lost. Reconnecting...</p>
      <button id="play" hidden>Turn on the sound</button>
      <div id="presenter" class="presenter" hidden>
        <figure id="stage" class="stage" data-source="screen"><video autoplay playsinline muted></video><figcaption></figcaption></figure>
        <div id="strip" class="strip"></div>
      </div>
      <div id="grid" class="grid"></div>
      <p id="pages" class="pages" hidden>
        <button id="prev">Previous</button> <span id="page-label"></span> <button id="next">Next</button>
      </p>
      <div class="controls">
        <button id="mute">Mute</button>
        <button id="camera">Stop camera</button>
        {{-- The browser opens its screen picker only from a click. --}}
        <button id="share">Share screen</button>
        <select id="camera-select" aria-label="Camera"></select>
        <select id="microphone-select" aria-label="Microphone"></select>
        <button id="leave">Leave</button>
      </div>
      <div id="audio" hidden></div>
    </section>
    <p id="note" role="alert"></p>
  </main>
</body>
</html>
