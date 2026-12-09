<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Interview</title>
  @vite(['resources/css/app.css', 'resources/js/interviewer.js'])
</head>
<body>
  <main>
    <h1 id="title">Interview</h1>
    <p><a href="/">All interviews</a> · <a id="summary-link" href="#">Summary</a></p>
    <div class="room">
      <div>
        <p class="controls" id="before">
          <button id="join">Join the interview</button>
          <span role="status" id="status"></span>
        </p>
        <section id="call" hidden>
          <p class="controls">
            <button id="leave">Leave</button>
            <button id="mute">Mute</button>
            <span class="recording" id="rec-badge" hidden>Recording</span>
            <span role="status" id="note"></span>
          </p>
          <div class="tiles" id="tiles"></div>
        </section>
      </div>
      <div class="side">
        <section id="panel" hidden>
          <h2>Panel chat (the candidate does not see it)</h2>
          <ol class="lines" id="panel-lines"></ol>
          <form id="panel-form">
            <input id="panel-text" maxlength="1000" placeholder="No other interviewer here" disabled>
            <button id="panel-send" disabled>Send</button>
          </form>
          <p role="alert" id="panel-error"></p>
        </section>
        <section>
          <h2>Recording</h2>
          <p id="rec-state"></p>
          <button id="record" disabled hidden>Start recording</button>
          <p id="rec-missing" hidden>Set RECORDER_URL and RECORDER_SECRET to record.</p>
          <p role="alert" id="rec-error"></p>
        </section>
        <section class="scores">
          <h2>Your scorecard</h2>
          <div id="criteria"></div>
          <textarea id="notes" rows="6" maxlength="5000" placeholder="Notes"></textarea>
          <p id="saved"></p>
        </section>
      </div>
    </div>
  </main>
</body>
</html>
