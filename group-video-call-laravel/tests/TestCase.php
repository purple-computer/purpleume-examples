<?php

namespace Tests;

use Illuminate\Foundation\Testing\TestCase as BaseTestCase;

abstract class TestCase extends BaseTestCase
{
    /** A well-formed API key secret from the SDK's test vectors. It belongs to no project. */
    public const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

    public const HOST_PASSCODE = 'host passcode for tests';

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.purpleume.api_secret' => self::API_SECRET,
            'services.host.passcode' => self::HOST_PASSCODE,
        ]);
    }
}
