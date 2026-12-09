<?php

declare(strict_types=1);

namespace App;

/** A missing setting: answered with a 500 that says what to set. */
final class ConfigError extends \RuntimeException
{
}
