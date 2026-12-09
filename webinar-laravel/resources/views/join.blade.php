<x-layout title="Webinar" script="resources/js/join.js">
    <h1>Webinar</h1>
    {{-- Here anyone with the address can attend. Check your registration list in SessionController::join if you need one. --}}
    <form id="join-form" class="join">
        <label>Your name <input id="name" name="name" required maxlength="40" autocomplete="name"></label>
        <button id="join">Join</button>
    </form>
    <p role="alert" id="error"></p>
    <p class="note">Presenting? <a href="/presenter" id="presenter-sign-in">Sign in as a presenter</a>.</p>
</x-layout>
