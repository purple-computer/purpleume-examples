<?php

namespace Tests\Unit;

use App\Services\Classes;
use Illuminate\Cache\ArrayStore;
use Illuminate\Cache\Repository;
use PHPUnit\Framework\TestCase;

class ClassesTest extends TestCase
{
    private function classes(): Classes
    {
        return new Classes(new Repository(new ArrayStore()));
    }

    public function test_codes_are_six_letters_and_digits_that_are_hard_to_mix_up(): void
    {
        for ($i = 0; $i < 50; $i++) {
            $this->assertTrue(Classes::isCode(Classes::newCode()));
        }
        foreach (['K7MQ2', 'K7MQ2DX', 'k7mq2d', 'K7MQ2O', 'K7MQ21', 42, null] as $bad) {
            $this->assertFalse(Classes::isCode($bad));
        }
    }

    public function test_names_are_cleaned_and_cut(): void
    {
        $this->assertSame('Ada Lovelace', Classes::cleanName(" Ada\u{200B}  Lovelace \x07"));
        $this->assertSame(Classes::MAX_NAME_LENGTH, mb_strlen(Classes::cleanName(str_repeat('é', 60))));
        $this->assertSame('', Classes::cleanName(" \u{2028}\t"));
        $this->assertSame('', Classes::cleanName(['Ada']));
        $this->assertSame('', Classes::cleanName("\xff\xfe"));
    }

    public function test_a_class_has_its_own_room_students_and_speakers(): void
    {
        $classes = $this->classes();
        $a = $classes->create();
        $b = $classes->create();
        $this->assertNotSame($a, $b);
        $this->assertMatchesRegularExpression('/^class-[0-9a-f-]{36}$/', $classes->get($a)['room']);
        $this->assertNotSame($classes->get($a)['room'], $classes->get($b)['room']);

        $student = $classes->addStudent($a);
        $this->assertMatchesRegularExpression('/^s-[0-9a-f-]{36}$/', $student);
        $this->assertTrue($classes->isStudent($a, $student));
        $this->assertFalse($classes->isStudent($b, $student));
        $this->assertNull($classes->addStudent('ZZZZZZ'));

        $this->assertFalse($classes->isAllowed($a, $student));
        $classes->setAllowed($a, $student, true);
        $this->assertTrue($classes->isAllowed($a, $student));
        $this->assertFalse($classes->isAllowed($b, $student));
        $classes->setAllowed($a, $student, false);
        $this->assertFalse($classes->isAllowed($a, $student));
    }

    public function test_an_ended_class_forgets_its_students(): void
    {
        $classes = $this->classes();
        $code = $classes->create();
        $student = $classes->addStudent($code);
        $classes->setAllowed($code, $student, true);
        $classes->end($code);
        $this->assertNull($classes->get($code));
        $this->assertFalse($classes->isStudent($code, $student));
        $this->assertFalse($classes->isAllowed($code, $student));
    }

    public function test_sessions_are_kept_on_the_server_behind_a_random_id(): void
    {
        $classes = $this->classes();
        $id = $classes->startSession(['role' => 'teacher', 'code' => 'K7MQ2D', 'identity' => 'teacher']);
        $this->assertSame(['role' => 'teacher', 'code' => 'K7MQ2D', 'identity' => 'teacher'], $classes->session($id));
        $this->assertNull($classes->session('forged'));
        $this->assertNull($classes->session(null));
        $classes->endSession($id);
        $this->assertNull($classes->session($id));
    }
}
