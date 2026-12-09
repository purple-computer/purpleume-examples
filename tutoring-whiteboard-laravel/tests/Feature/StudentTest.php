<?php

namespace Tests\Feature;

use Tests\TestCase;

class StudentTest extends TestCase
{
    public function test_the_link_sets_a_cookie_and_opens_the_lesson_page(): void
    {
        $lesson = $this->openLesson();
        $cookie = $this->openLink($lesson);
        $this->asStudent($cookie)->get("/student/{$lesson['room']}")->assertOk()
            ->assertSee('Join the lesson as the student')->assertSee('Your name')
            ->assertDontSee($lesson['key']);
    }

    public function test_a_wrong_link_or_no_cookie_shows_what_happened(): void
    {
        $lesson = $this->openLesson();
        $this->resetCookies();
        $this->get('/join/not-a-key-of-this-server-0000')->assertNotFound()->assertSee('not a lesson of this server');
        $this->get('/join/x')->assertNotFound();
        $this->asStudent(null)->get("/student/{$lesson['room']}")->assertForbidden()->assertSee('Ask your tutor');
        $other = $this->openLesson();
        $this->asStudent($this->openLink($other))->get("/student/{$lesson['room']}")->assertForbidden();
    }

    public function test_link_attempts_are_limited(): void
    {
        $this->resetCookies();
        for ($i = 0; $i < 30; $i++) {
            $this->get("/join/guess-{$i}-aaaaaaaaaaaaaaaaaaaa")->assertNotFound();
        }
        $this->get('/join/guess-x-aaaaaaaaaaaaaaaaaaaa')->assertStatus(429);
    }

    public function test_the_health_check(): void
    {
        $this->get('/healthz')->assertOk();
    }
}
