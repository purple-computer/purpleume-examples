<?php

namespace App\Console\Commands;

use App\Services\EventInbox;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Purpleume\PurpleumeClient;

/**
 * Recovers events that did not arrive by webhook, from GET /v1/events. An
 * endpoint that is down for about 24 hours, or disabled, does not get those
 * events later.
 */
class CatchUp extends Command
{
    protected $signature = 'purpleume:catch-up {--since= : RFC 3339 time; default 24 hours before the newest recorded event}';

    protected $description = 'Record and queue the events of the last days that did not arrive by webhook';

    public function handle(EventInbox $inbox, PurpleumeClient $client): int
    {
        $now = time();
        // Events are kept for 30 days.
        $oldest = $now - 30 * 86400 + 60;
        if (($since = $this->option('since')) !== null) {
            $start = strtotime((string) $since);
            if ($start === false) {
                $this->error("Not a time: {$since}");

                return self::FAILURE;
            }
        } else {
            // Deliveries are not ordered and are retried for about 24 hours,
            // so look back that far before the newest recorded event.
            $newest = DB::table('webhook_events')->max('created');
            $start = $newest !== null ? (int) $newest - 86400 : $oldest;
        }
        $start = max($start, $oldest);

        $listed = $accepted = 0;
        // listAll fetches the pages one after another, oldest event first.
        foreach ($client->events->listAll(since: gmdate('Y-m-d\TH:i:s\Z', $start), limit: 200) as $event) {
            $listed++;
            if ($inbox->accept($event, 'catch-up')) {
                $accepted++;
            }
        }
        $this->info(sprintf('Since %s: %d events listed, %d queued now, %d recorded before.', gmdate('c', $start), $listed, $accepted, $listed - $accepted));

        return self::SUCCESS;
    }
}
