<x-layout title="Webinar" script="resources/js/webinar.js">
    <div class="{{ $person['role'] }}" id="webinar" data-role="{{ $person['role'] }}">
        <p role="status" id="status-line"><span id="status">Connecting...</span> {{ $person['name'] }} · <span id="count">1</span> in the room <span class="note" id="note"></span></p>
        <div class="controls">
            @if ($person['role'] === 'presenter')
                <button type="button" id="slides" hidden>Share slides</button>
            @endif
            {{-- Some browsers do not play sound until the user clicks something. --}}
            <button type="button" id="play" hidden>Play sound</button>
            <button type="button" id="leave">Leave</button>
            @if ($person['role'] === 'presenter')
                <a href="/attendance">Attendance</a>
                <button type="button" id="sign-out">Sign out</button>
            @endif
        </div>

        <section class="stage">
            <figure class="slides" id="slides-view" hidden><video playsinline muted></video></figure>
            <div class="cameras" id="cameras"><p class="wait" id="no-presenters">The presenters have not joined yet.</p></div>
        </section>

        <section class="qa" aria-label="Questions">
            <h2>Questions</h2>
            <ol id="on-stage"></ol>
            @if ($person['role'] !== 'presenter')
                <form id="ask">
                    <input name="text" maxlength="300" placeholder="Ask the presenters a question" aria-label="Question" autocomplete="off" disabled>
                    <button disabled>Ask</button>
                </form>
            @else
                <h3>Waiting for approval</h3>
                <ul id="incoming"><li class="wait">No questions yet.</li></ul>
            @endif
        </section>
    </div>
</x-layout>
