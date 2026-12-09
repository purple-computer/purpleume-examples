<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Support widget demo</title>
  <style>
    body { margin: 0 auto; padding: 2rem 1.5rem; max-width: 46rem; font: 16px/1.6 Georgia, serif; color: #222; }
    code, pre { font-family: ui-monospace, monospace; font-size: .9em; }
    pre { padding: 1rem; background: #f2f2f2; overflow-x: auto; white-space: pre-wrap; word-break: break-all; }
  </style>
</head>
<body>
  <h1>A site with the support widget</h1>
  <p>This page stands for your customer's website. The button in the bottom right corner comes from one line in the HTML:</p>
  <pre id="snippet"></pre>
  <p>Press it to wait for an agent. Answer from the <a href="/agent">support console</a> in another window.</p>
  <p>To embed it on another site, add that site's origin to <code>ALLOWED_ORIGINS</code> on the server.</p>
  <script>
    document.getElementById('snippet').textContent =
      `<script src="${location.origin}/widget.js" data-label="Talk to us on video" async><\/script>`;
  </script>
  <script src="/widget.js" data-label="Talk to us on video" async></script>
</body>
</html>
