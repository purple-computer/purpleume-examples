{{-- The visit, the same for both sides. resources/js/call.js draws into it. --}}
<section id="call" hidden>
    <p id="call-status" role="status"></p>
    <div class="stage">
        <figure id="peer"></figure>
        <figure id="self"></figure>
    </div>
    <div class="controls">
        <button type="button" id="mute">Mute</button>
        <button type="button" id="camera">Camera off</button>
        {{-- Some browsers do not play sound until the user clicks something. --}}
        <button type="button" id="sound" hidden>Play sound</button>
        <button type="button" id="{{ $leave }}">{{ $leaveLabel }}</button>
    </div>
    <section class="chat" aria-label="Chat">
        <ol id="lines"></ol>
        <form id="chat-form">
            <input id="chat-input" maxlength="500" placeholder="Type a message, for example a medicine name" aria-label="Message" autocomplete="off">
            <button>Send</button>
        </form>
    </section>
</section>
