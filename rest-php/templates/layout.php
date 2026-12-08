<?php
/** @var string $content */
/** @var bool $signedIn */
/** @var string $csrf */
/** @var ?string $flash */
use function RestPhp\e;
?><!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Rooms (operator console)</title>
  <style>
    body { font: 15px/1.5 system-ui, sans-serif; margin: 2rem auto; max-width: 960px; padding: 0 1rem; color: #1d1b2e; }
    h1 { font-size: 1.4rem; } h2 { font-size: 1.1rem; margin-top: 2rem; }
    table { border-collapse: collapse; width: 100%; } th, td { text-align: left; padding: .35rem .5rem; border-bottom: 1px solid #ddd; vertical-align: top; }
    form.inline { display: inline; } form.row { display: flex; gap: .5rem; flex-wrap: wrap; align-items: center; margin: .5rem 0; }
    button { font: inherit; padding: .2rem .6rem; cursor: pointer; } button.danger { color: #a3122b; }
    input { font: inherit; padding: .2rem .4rem; } .flash { color: #4b3f99; } .error { color: #a3122b; } .muted { color: #777; }
    code { word-break: break-all; }
  </style>
</head>
<body>
  <h1><a href="/">Rooms</a></h1>
  <?php if ($signedIn): ?>
    <form class="inline" method="post" action="/signout"><input type="hidden" name="csrf" value="<?= e($csrf) ?>"><button>Sign out</button></form>
  <?php endif ?>
  <?php if ($flash !== null): ?><p class="flash" role="status"><?= e($flash) ?></p><?php endif ?>
  <?= $content ?>
</body>
</html>
