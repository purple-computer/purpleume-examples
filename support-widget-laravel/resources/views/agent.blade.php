<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>Support console</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 1.5rem; font: 15px/1.5 system-ui, sans-serif; color: #1d1b2e; background: #f6f5fb; }
    h1 { margin: 0 0 1rem; font-size: 1.3rem; }
    h2 { font-size: 1rem; margin: 1.25rem 0 .5rem; }
    form, .controls { display: flex; flex-wrap: wrap; gap: .5rem; align-items: end; }
    label { display: grid; gap: .2rem; font-size: .85rem; }
    input { padding: .45rem .6rem; border: 1px solid #c9c6da; border-radius: 6px; font: inherit; }
    button { padding: .45rem .9rem; border: 0; border-radius: 6px; background: #3f3a8f; color: #fff; font: inherit; cursor: pointer; }
    button.secondary { background: #e3e1f0; color: #1d1b2e; }
    button.danger { background: #c0392b; }
    button:disabled { opacity: .5; cursor: default; }
    table { border-collapse: collapse; width: 100%; max-width: 900px; background: #fff; }
    th, td { text-align: left; padding: .45rem .6rem; border-bottom: 1px solid #e3e1f0; font-size: .9rem; word-break: break-all; }
    #status { min-height: 1.5em; color: #4d4a63; }
    .call { display: grid; grid-template-columns: 2fr 1fr; gap: .75rem; max-width: 900px; margin-bottom: .75rem; }
    .call > div { background: #000; border-radius: 8px; overflow: hidden; aspect-ratio: 4 / 3; }
    .call video { width: 100%; height: 100%; object-fit: cover; display: block; }
    [hidden] { display: none !important; }
  </style>
  @vite('resources/js/agent.js')
</head>
<body>
  <h1>Support console</h1>

  {{-- A mock sign-in with one passcode (AGENT_PASSCODE). Use your real sign-in instead. --}}
  <form id="sign-in" hidden>
    <label>Your name <input id="agent-name" maxlength="40" autocomplete="name" value="Support"></label>
    <label>Passcode <input id="passcode" type="password" required autocomplete="current-password"></label>
    <button>Sign in</button>
  </form>

  <section id="console" hidden>
    <p>Signed in as <strong id="me"></strong> <button class="secondary" id="sign-out">Sign out</button></p>

    <section id="in-call" hidden>
      <h2>On a call with <span id="visitor"></span></h2>
      <p id="visitor-page"></p>
      <div class="call"><div id="remote"></div><div id="local"></div></div>
      <div class="controls">
        <button class="secondary" id="mute">Mute</button>
        <button class="secondary" id="camera">Camera off</button>
        <button class="secondary" id="screen">Share screen</button>
        <button class="secondary" id="sound" hidden>Play sound</button>
        <button class="danger" id="hang-up">Hang up</button>
      </div>
    </section>

    <h2>Waiting</h2>
    <table>
      <thead><tr><th>Visitor</th><th>Page</th><th>Waiting</th><th></th></tr></thead>
      <tbody id="queue"></tbody>
    </table>
    <p id="empty">Nobody is waiting.</p>
  </section>

  <p id="status" role="status"></p>
</body>
</html>
