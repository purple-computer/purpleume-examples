<?php

namespace App\Services;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use RuntimeException;

/** The Go recorder in recorder/: a participant of your own that writes every track to a file. */
class Recorder
{
    public function __construct(private ?string $url, #[\SensitiveParameter] private ?string $secret)
    {
    }

    /** Both settings are there: the URL, and a shared secret of 16 or more characters. */
    public function ready(): bool
    {
        return (string) $this->url !== '' && strlen((string) $this->secret) >= 16;
    }

    /** True when $authorization is "Bearer <RECORDER_SECRET>": the recorder's report. */
    public function isRecorder(?string $authorization): bool
    {
        return $this->ready() && is_string($authorization)
            && hash_equals(hash('sha256', "Bearer {$this->secret}"), hash('sha256', $authorization));
    }

    /**
     * Asks the recorder to join the room. 409 means it is already recording it.
     *
     * @throws RuntimeException when the recorder cannot be reached or refuses
     */
    public function start(string $room): void
    {
        try {
            $answer = Http::withToken((string) $this->secret)->timeout(10)->acceptJson()
                ->post(rtrim((string) $this->url, '/').'/record', ['room' => $room]);
        } catch (ConnectionException $e) {
            throw new RuntimeException($e->getMessage(), 0, $e);
        }
        if (! $answer->successful() && $answer->status() !== 409) {
            throw new RuntimeException("the recorder answered {$answer->status()}: ".mb_substr($answer->body(), 0, 300));
        }
    }

    /**
     * The recorder's report, checked: its room and plain file names.
     *
     * @return array{room: string, files: list<string>, error?: string}|null
     */
    public static function parseReport(mixed $body): ?array
    {
        if (! is_array($body) || ! is_string($body['room'] ?? null) || preg_match('/^interview-[0-9a-f]{10}$/', $body['room']) !== 1) {
            return null;
        }
        $files = $body['files'] ?? null;
        if (! is_array($files) || ! array_is_list($files) || count($files) > 100) {
            return null;
        }
        foreach ($files as $file) {
            if (! is_string($file) || preg_match('/^[\w.@-]{1,200}$/', $file) !== 1) {
                return null;
            }
        }
        $report = ['room' => $body['room'], 'files' => $files];
        if (is_string($body['error'] ?? null) && $body['error'] !== '') {
            $report['error'] = mb_substr($body['error'], 0, 500);
        }

        return $report;
    }
}
