<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Online class</title>
  @vite(['resources/css/app.css', 'resources/js/app.js'])
</head>
<body>
  <h1>Online class</h1>
  <p id="note" class="note" role="status"></p>

  <div id="home" class="forms" hidden>
    <form id="join-form" aria-label="Join as a student">
      <h2>Join a class</h2>
      <label>Class code <input id="code" maxlength="6" autocomplete="off" required></label>
      <label>Your name <input id="name" maxlength="40" required></label>
      <button>Join</button>
    </form>
    {{-- Stands in for your sign-in: replace it with your own accounts. --}}
    <form id="teacher-form" aria-label="Start a class as the teacher">
      <h2>Teach a class</h2>
      <label>Teacher passcode <input id="passcode" type="password" autocomplete="current-password" required></label>
      <button>Start a class</button>
    </form>
  </div>

  <div id="class" hidden>
    <p id="class-code" class="code" hidden>Class code <b data-testid="class-code"></b>. Students join at <a id="class-link"></a></p>
    <p id="status" class="status" role="status"></p>
    <div id="controls" class="controls"></div>
    <p id="paused" class="paused" role="status" hidden>Moderation is paused, so video in this class is not being checked right now.</p>
    <div class="stage">
      <div id="main" class="main"></div>
      <div id="side" class="side"></div>
    </div>
    <section id="students" class="students" aria-label="Students" hidden>
      <h2>Students</h2>
      <p id="nobody" class="note">Nobody has joined yet. Give the students the class code.</p>
      <ul id="student-list"></ul>
    </section>
    <section class="chat" aria-label="Chat">
      <ol id="lines"></ol>
      <form id="chat-form">
        <input id="chat-input" maxlength="500" placeholder="Type a message" aria-label="Message" autocomplete="off">
        <button id="chat-send">Send</button>
      </form>
    </section>
  </div>

</body>
</html>
