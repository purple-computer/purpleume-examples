<?php

namespace Tests\Unit;

use App\Services\Meetings;
use PHPUnit\Framework\TestCase;
use Tests\TestCase as AppTestCase;

class MeetingsTest extends TestCase
{
    private function meetings(string $secret = AppTestCase::API_SECRET): Meetings
    {
        return new Meetings($secret);
    }

    public function test_an_id_made_by_the_server_names_a_room_and_a_changed_or_made_up_one_does_not(): void
    {
        $id = $this->meetings()->newId();
        $this->assertMatchesRegularExpression('/^meet-[a-z0-9]{10}$/', $this->meetings()->roomOf($id));
        $this->assertNotSame($this->meetings()->roomOf($this->meetings()->newId()), $this->meetings()->roomOf($id));

        [$random, $tag] = explode('-', $id);
        $other = substr($random, 0, 9).($random[9] === 'a' ? 'b' : 'a');
        $this->assertNull($this->meetings()->roomOf("{$other}-{$tag}"));
        foreach (['', 'meet', "{$random}-000000000000", $random, 42, null] as $bad) {
            $this->assertNull($this->meetings()->roomOf($bad));
        }
        // Made with another API key: not a meeting of this server.
        $this->assertNull($this->meetings(AppTestCase::API_SECRET.'x')->roomOf($id));
    }

    public function test_the_cookie_comes_back_unchanged_and_a_changed_or_expired_one_does_not(): void
    {
        $attendee = ['meeting' => 'm', 'identity' => 'u-1', 'name' => 'Ada'];
        $sealed = $this->meetings()->seal($attendee, 1_000);
        $this->assertSame([...$attendee, 'exp' => 1_000 + Meetings::SESSION_SECONDS], $this->meetings()->unseal($sealed, 1_001));

        $this->assertNull($this->meetings()->unseal($sealed, 1_000 + Meetings::SESSION_SECONDS));
        [$data, $mac] = explode('.', $sealed);
        $forged = rtrim(strtr(base64_encode(json_encode([...$attendee, 'identity' => 'u-2', 'exp' => 9_999_999_999])), '+/', '-_'), '=');
        $this->assertNull($this->meetings()->unseal("{$forged}.{$mac}", 1_001));
        $this->assertNull($this->meetings(AppTestCase::API_SECRET.'x')->unseal($sealed, 1_001));
        foreach (['', 'x', "{$data}.", null, 42] as $bad) {
            $this->assertNull($this->meetings()->unseal($bad, 1_001));
        }
    }

    public function test_names_are_trimmed_cut_and_cleaned(): void
    {
        $this->assertSame('Ada Lovelace', Meetings::cleanName("  Ada\u{200B} Love\x07lace "));
        $this->assertSame(40, mb_strlen(Meetings::cleanName(str_repeat('é', 50))));
        $this->assertSame('', Meetings::cleanName(['Ada']));
        $this->assertSame('', Meetings::cleanName("\n\t "));
    }

    public function test_passcodes_are_compared_whole(): void
    {
        $this->assertTrue(Meetings::samePasscode('a long passcode', 'a long passcode'));
        $this->assertFalse(Meetings::samePasscode('a long passcod', 'a long passcode'));
        $this->assertFalse(Meetings::samePasscode(null, 'a long passcode'));
    }
}
