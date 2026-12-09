<x-layout title="Lesson {{ $lesson['room'] }}" script="resources/js/lesson.js">
    <h1>Tutoring whiteboard</h1>
    @if ($studentUrl)
        <p>Send this link to the student: <input id="student-link" class="wide" readonly value="{{ $studentUrl }}" onfocus="this.select()"></p>
    @endif

    <form id="join-form" data-room="{{ $lesson['room'] }}" data-role="{{ $role }}">
        @if ($role === 'student')
            <label>Your name <input id="name" name="name" required maxlength="40"></label>
        @else
            <input id="name" type="hidden" value="">
        @endif
        <button id="join" disabled>Join the lesson as the {{ $role }}</button>
    </form>

    <div class="lesson" id="lesson" hidden>
        <section>
            <div id="people"></div>
            <p class="controls">
                <button type="button" id="leave">Leave</button>
                <button type="button" id="mute">Mute</button>
                {{-- Some browsers do not play sound until the user clicks something. --}}
                <button type="button" id="play" hidden>Play sound</button>
            </p>
        </section>
        <section class="board" id="whiteboard">
            <p class="controls">
                <span id="tools" class="controls"></span>
                <button type="button" id="prev">Previous</button>
                <span id="page"></span>
                <button type="button" id="next">New page</button>
                <button type="button" id="clear">Clear page</button>
                <button type="button" id="download">Download PNG</button>
            </p>
            <div class="surface">
                <canvas id="board"></canvas>
                <span class="pointer" hidden></span>
            </div>
        </section>
    </div>
    <p role="status" id="status"></p>
</x-layout>
