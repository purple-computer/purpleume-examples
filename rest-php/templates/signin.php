<?php use function RestPhp\e; ?>
<?php if (isset($error)): ?><p class="error" role="alert"><?= e($error) ?></p><?php endif ?>
<form class="row" method="post" action="/signin">
  <input type="hidden" name="csrf" value="<?= e($csrf) ?>">
  <label>Passcode <input type="password" name="passcode" autocomplete="current-password" required></label>
  <button>Sign in</button>
</form>
