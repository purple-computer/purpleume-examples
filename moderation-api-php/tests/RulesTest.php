<?php

declare(strict_types=1);

namespace App\Tests;

use App\Rules;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class RulesTest extends TestCase
{
    public function testAuthorizedWantsExactlyBearerAndThePasscode(): void
    {
        self::assertTrue(Rules::authorized('Bearer correct-horse-battery', 'correct-horse-battery'));
        self::assertFalse(Rules::authorized('Bearer correct-horse-batter', 'correct-horse-battery'));
        self::assertFalse(Rules::authorized('correct-horse-battery', 'correct-horse-battery'));
        self::assertFalse(Rules::authorized('Basic correct-horse-battery', 'correct-horse-battery'));
        self::assertFalse(Rules::authorized('Bearer ', 'correct-horse-battery'));
        self::assertFalse(Rules::authorized(null, 'correct-horse-battery'));
    }

    public function testSettingsPatchKeepsKnownFields(): void
    {
        $body = ['enabled' => true, 'mode' => 'auto', 'failMode' => 'closed', 'actions' => ['violence' => 'blur'], 'thresholds' => ['dangerous' => 0.9], 'sources' => ['camera'], 'allowExternalProcessing' => false];
        self::assertEquals($body, Rules::settingsPatch($body));
    }

    /**
     * @return iterable<array{mixed}>
     */
    public static function badSettings(): iterable
    {
        foreach ([
            null, [], 'x', [1, 2],
            ['allowDistillation' => true],
            ['enabled' => 'yes'], ['enabled' => 1],
            ['mode' => 'sometimes'], ['failMode' => 'half'],
            ['actions' => []], ['actions' => ['hate' => 'block']], ['actions' => ['sexual' => 'ban']],
            ['thresholds' => ['sexual' => 0.49]], ['thresholds' => ['sexual' => 1]], ['thresholds' => ['sexual' => '0.9']],
            ['sources' => ['microphone']], ['sources' => ['camera', 'camera']], ['sources' => ['a' => 'camera']],
        ] as $body) {
            yield [$body];
        }
    }

    #[DataProvider('badSettings')]
    public function testSettingsPatchRefusesEverythingElse(mixed $body): void
    {
        self::assertIsString(Rules::settingsPatch($body));
    }

    public function testIncidentQueryChecksTheFilters(): void
    {
        self::assertSame(['limit' => 50], Rules::incidentQuery([]));
        $q = Rules::incidentQuery(['room' => 'a.b:c-d_e', 'since' => '2026-12-01T00:00:00Z', 'limit' => '200', 'region' => 'global']);
        self::assertIsArray($q);
        self::assertSame('a.b:c-d_e', $q['room']);
        self::assertSame(200, $q['limit']);
        self::assertSame('global', $q['region']);
        self::assertInstanceOf(\DateTimeImmutable::class, $q['since']);
        foreach ([['room' => 'a b'], ['since' => 'yesterday'], ['limit' => '0'], ['limit' => '201'], ['limit' => '1.5'], ['cursor' => str_repeat('x', 513)], ['region' => 'NOT'], ['room' => ['array']]] as $bad) {
            if (isset($bad['room']) && \is_array($bad['room'])) {
                self::assertSame(['limit' => 50], Rules::incidentQuery($bad), 'an array is ignored');
                continue;
            }
            self::assertIsString(Rules::incidentQuery($bad), json_encode($bad));
        }
    }
}
