<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Summary</title>
  @vite(['resources/css/app.css', 'resources/js/summary.js'])
</head>
<body>
  <main>
    <h1 id="title">Summary</h1>
    <p><span id="when"></span> · <a href="/">All interviews</a></p>
    <table id="summary"><thead><tr id="head"><th>Criterion</th><th>Average</th></tr></thead><tbody id="rows"></tbody></table>
    <h2>Notes</h2>
    <div id="notes"></div>
    <h2>Recording</h2>
    <p id="recording"></p>
    <ul id="files"></ul>
  </main>
</body>
</html>
