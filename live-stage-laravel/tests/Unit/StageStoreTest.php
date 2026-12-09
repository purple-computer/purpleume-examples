<?php

namespace Tests\Unit;

use App\Services\StageStore;
use Illuminate\Cache\ArrayStore;
use Illuminate\Cache\Repository;
use PHPUnit\Framework\TestCase;

class StageStoreTest extends TestCase
{
    private float $now = 1_000_000.0;

    private function store(): StageStore
    {
        return new StageStore(new Repository(new ArrayStore()), fn () => $this->now);
    }

    public function test_a_new_viewer_is_in_the_audience_and_keeps_their_name(): void
    {
        $s = $this->store();
        $this->assertSame('audience', $s->touch('v-1', 'Ada')['state']);
        $this->assertSame('Ada', $s->touch('v-1')['name']);
    }

    public function test_hands_go_up_and_down_oldest_first_and_time_out(): void
    {
        $s = $this->store();
        $s->setHand('v-1', true);
        $this->now += 1;
        $s->setHand('v-2', true);
        $s->setHand('v-1', true); // raising again keeps the place
        $this->assertSame(['v-1', 'v-2'], array_column($s->list()['hands'], 'id'));

        $s->setHand('v-2', false);
        $this->assertSame(['v-1'], array_column($s->list()['hands'], 'id'));

        // A page that stops asking for 20 seconds: the hand is dropped.
        $this->now += StageStore::HAND_TTL_SECONDS + 1;
        $this->assertSame([], $s->list()['hands']);
        $this->assertSame('not_raised', $s->bring('v-1', 'v-1.stage-a'));
    }

    public function test_bring_on_stage_and_send_back(): void
    {
        $s = $this->store();
        $this->assertSame('not_raised', $s->bring('v-1', 'v-1.stage-a'));
        $s->setHand('v-1', true);
        $this->assertSame('ok', $s->bring('v-1', 'v-1.stage-a'));
        $this->assertSame('stage', $s->touch('v-1')['state']);
        $this->assertSame([], $s->list()['hands']);
        $this->assertSame(['v-1.stage-a'], array_column($s->list()['stage'], 'stageIdentity'));
        // Lowering the hand on stage changes nothing.
        $this->assertSame('stage', $s->setHand('v-1', false)['state']);

        $this->assertSame('v-1.stage-a', $s->sendBack('v-1'));
        $this->assertSame('audience', $s->touch('v-1')['state']);
        $this->assertNull($s->sendBack('v-1'));
        $this->assertSame([], $s->list()['stage']);
    }

    public function test_the_stage_takes_three_guests(): void
    {
        $s = $this->store();
        foreach (range(1, StageStore::STAGE_MAX + 1) as $i) {
            $s->setHand("v-{$i}", true);
        }
        foreach (range(1, StageStore::STAGE_MAX) as $i) {
            $this->assertSame('ok', $s->bring("v-{$i}", "v-{$i}.stage"));
        }
        $this->assertSame('full', $s->bring('v-4', 'v-4.stage'));
        $s->sendBack('v-1');
        $this->assertSame('ok', $s->bring('v-4', 'v-4.stage'));
    }

    public function test_each_turn_on_stage_has_its_own_identity(): void
    {
        $a = StageStore::newStageIdentity('v-1');
        $this->assertMatchesRegularExpression('/^v-1\.stage-[0-9a-f]{8}$/', $a);
        $this->assertNotSame($a, StageStore::newStageIdentity('v-1'));
    }
}
