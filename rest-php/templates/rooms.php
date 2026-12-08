<?php
/** @var list<array<string, mixed>> $rooms */
use function RestPhp\e;
?>
<?php if ($rooms === []): ?>
  <p class="muted">No room is open. A room starts when its first participant joins.</p>
<?php else: ?>
  <table>
    <thead><tr><th>Room</th><th>People</th><th>Started</th><th>Moderated</th></tr></thead>
    <tbody>
    <?php foreach ($rooms as $room): ?>
      <tr data-room="<?= e($room['name']) ?>" data-count="<?= e($room['participantCount'] ?? 0) ?>">
        <td><a href="/room?<?= e(http_build_query(['name' => $room['name']])) ?>"><?= e($room['name']) ?></a></td>
        <td><?= e($room['participantCount'] ?? 0) ?></td>
        <td><?= e($room['createdAt'] ?? '') ?></td>
        <td><?= ($room['moderated'] ?? false) ? 'yes' : 'no' ?></td>
      </tr>
    <?php endforeach ?>
    </tbody>
  </table>
<?php endif ?>
<p><a href="/">Refresh</a></p>

<h2>Look into a room</h2>
<form class="row" method="post" action="/token">
  <input type="hidden" name="csrf" value="<?= e($csrf) ?>">
  <input name="room" placeholder="room name" required>
  <input name="identity" placeholder="your identity" value="operator" required>
  <label><input type="checkbox" name="publish" value="1"> may send camera and microphone</label>
  <button>Mint a token</button>
</form>
<p class="muted">The token is valid for <?= e(intdiv($tokenTtl, 60)) ?> minutes. Use it in your own client to join the room; without the box it can only watch and listen.</p>
<?php if ($token !== null): ?>
  <p>Token for <?= e($token['room']) ?>: <code id="token"><?= e($token['value']) ?></code></p>
<?php endif ?>
