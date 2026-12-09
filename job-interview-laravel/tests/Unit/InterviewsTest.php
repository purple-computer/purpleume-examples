<?php

namespace Tests\Unit;

use App\Services\Interviews;
use App\Services\Recorder;
use PHPUnit\Framework\TestCase;

class InterviewsTest extends TestCase
{
    public function test_text_is_trimmed_and_limited(): void
    {
        $this->assertSame('Grace', Interviews::cleanText('  Grace ', 80));
        $this->assertNull(Interviews::cleanText(str_repeat('x', 81), 80));
        $this->assertNull(Interviews::cleanText("Gra\nce", 80));
        $this->assertNull(Interviews::cleanText(['Grace'], 80));
        $this->assertNull(Interviews::cleanText('   ', 80));
    }

    public function test_the_summary_averages_over_those_who_scored(): void
    {
        $interview = ['scorecards' => [
            'a' => ['scores' => (object) ['Communication' => 5, 'Collaboration' => 3]],
            'b' => ['scores' => (object) ['Communication' => 2]],
        ]];
        $totals = Interviews::summary($interview);
        $this->assertSame(['average' => 3.5, 'count' => 2], $totals['Communication']);
        $this->assertSame(['average' => 3.0, 'count' => 1], $totals['Collaboration']);
        $this->assertSame(['average' => null, 'count' => 0], $totals['Problem solving']);
    }

    public function test_reports_name_an_interview_room_and_plain_files(): void
    {
        $this->assertSame(['room' => 'interview-0123456789', 'files' => ['a.mkv']], Recorder::parseReport(['room' => 'interview-0123456789', 'files' => ['a.mkv']]));
        $this->assertSame('x', Recorder::parseReport(['room' => 'interview-0123456789', 'files' => [], 'error' => 'x'])['error']);
        foreach ([null, [], ['room' => 'other', 'files' => []], ['room' => 'interview-0123456789', 'files' => ['a/b']], ['room' => 'interview-0123456789', 'files' => array_fill(0, 101, 'a')]] as $bad) {
            $this->assertNull(Recorder::parseReport($bad));
        }
    }
}
