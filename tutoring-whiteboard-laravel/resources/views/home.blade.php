<x-layout title="Tutoring whiteboard" script="resources/js/home.js">
    <h1>Tutoring whiteboard</h1>
    @if ($tutor)
        <p class="small">Signed in as {{ $tutor['name'] }} <button type="button" id="sign-out">Sign out</button></p>
        <form id="open-form">
            <button id="open">Open a lesson</button>
        </form>
        @if ($lessons)
            <h2>Your open lessons</h2>
            <ul>
                @foreach ($lessons as $lesson)
                    <li><a href="/lessons/{{ $lesson['room'] }}">{{ $lesson['room'] }}</a>, until {{ gmdate('H:i', $lesson['expiresAt']) }} UTC</li>
                @endforeach
            </ul>
        @endif
    @else
        {{-- A mock sign-in with one passcode (TUTOR_PASSCODE). Use your real sign-in instead. --}}
        <form id="sign-in">
            <label>Your name <input id="tutor-name" maxlength="40" autocomplete="name" value="Tutor"></label>
            <label>Passcode <input id="passcode" type="password" required autocomplete="current-password"></label>
            <button>Sign in</button>
        </form>
    @endif
    <p role="status" id="status"></p>
</x-layout>
