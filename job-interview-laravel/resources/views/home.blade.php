<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Video interviews</title>
  @vite(['resources/css/app.css', 'resources/js/home.js'])
</head>
<body>
  <main>
    <h1>Video interviews</h1>
    <section id="signed-out" hidden>
      <p>Interviewers sign in here. Candidates open the link they were sent.</p>
      <form id="sign-in-form">
        <label>Your name <input id="iv-name" name="name" required maxlength="60"></label>
        <label>Interviewer passcode <input id="iv-passcode" name="passcode" type="password" required></label>
        <button id="sign-in">Sign in</button>
      </form>
    </section>
    <section id="signed-in" hidden>
      <p class="controls">Signed in as <span id="me"></span> <button id="sign-out">Sign out</button></p>
      <h2>Schedule an interview</h2>
      <form id="schedule-form">
        <label>Candidate <input id="candidate-name" name="candidateName" required maxlength="80"></label>
        <label>Position <input id="position" name="position" required maxlength="80"></label>
        <button id="schedule">Schedule</button>
      </form>
      <p id="link-line" hidden>Send this link to the candidate: <input id="candidate-link" class="wide" readonly></p>
      <h2>Interviews</h2>
      <table><tbody id="interviews"></tbody></table>
    </section>
    <p role="alert" id="error"></p>
  </main>
</body>
</html>
