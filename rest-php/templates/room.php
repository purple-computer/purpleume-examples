<?php
/** @var string $name */
/** @var array<string, mixed> $room */
/** @var list<array<string, mixed>> $participants */
use function RestPhp\e;

$hidden = static fn (array $fields): string => implode('', array_map(
    static fn ($k, $v) => '<input type="hidden" name="' . e($k) . '" value="' . e($v) . '">',
    array_keys($fields),
    $fields,
));
?>
<h2>Room <?= e($name) ?> <span class="muted">(<?= e(count($participants)) ?> in it, started <?= e($room['createdAt'] ?? '') ?>)</span></h2>
<table>
  <thead><tr><th>Identity</th><th>Name</th><th>Joined</th><th>Tracks</th><th></th></tr></thead>
  <tbody>
  <?php foreach ($participants as $p):
      $tracks = $p['tracks'] ?? [];
      $muted = array_map(static fn ($t) => $t['source'], array_filter($tracks, static fn ($t) => $t['muted'] ?? false));
      $base = ['csrf' => $csrf, 'room' => $name, 'identity' => $p['identity']]; ?>
    <tr data-identity="<?= e($p['identity']) ?>" data-tracks="<?= e(implode(',', array_map(static fn ($t) => $t['source'], $tracks))) ?>" data-muted="<?= e(implode(',', $muted)) ?>">
      <td><?= e($p['identity']) ?></td>
      <td><?= e($p['name'] ?? '') ?></td>
      <td><?= e($p['joinedAt'] ?? '') ?></td>
      <td><?= e(implode(', ', array_map(static fn ($t) => $t['source'] . (($t['muted'] ?? false) ? ' (muted)' : ''), $tracks))) ?></td>
      <td>
        <form class="inline" method="post" action="/participant/mute"><?= $hidden($base + ['muted' => '1']) ?><button>Mute mic</button></form>
        <form class="inline" method="post" action="/participant/mute"><?= $hidden($base + ['muted' => '0']) ?><button>Unmute mic</button></form>
        <form class="inline" method="post" action="/participant/remove"><?= $hidden($base) ?><button class="danger">Remove</button></form>
        <form class="inline" method="post" action="/participant/remove" onsubmit="return confirm('Remove and keep them out of this room?')"><?= $hidden($base + ['ban' => '1']) ?><button class="danger">Remove and ban</button></form>
      </td>
    </tr>
  <?php endforeach ?>
  </tbody>
</table>

<form class="row" method="post" action="/room/message">
  <?= $hidden(['csrf' => $csrf, 'room' => $name]) ?>
  <input name="payload" placeholder="Announcement to everyone in the room" size="40" maxlength="4096" required>
  <button>Send</button>
</form>

<form class="row" method="post" action="/room/close" onsubmit="return confirm('Close the room? Everyone in it is disconnected.')">
  <?= $hidden(['csrf' => $csrf, 'room' => $name]) ?>
  <button class="danger">Close room (disconnects everyone)</button>
</form>
