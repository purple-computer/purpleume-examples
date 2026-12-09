<x-layout title="Presenter sign-in" script="resources/js/join.js">
    <h1>Presenter sign-in</h1>
    {{-- A mock sign-in with one passcode (PRESENTER_PASSCODE). Use your real sign-in instead. --}}
    <form id="sign-in" class="join">
        <label>Your name <input id="presenter-name" maxlength="40" autocomplete="name" value="Presenter"></label>
        <label>Passcode <input id="passcode" type="password" required autocomplete="current-password"></label>
        <button>Sign in</button>
    </form>
    <p role="alert" id="error"></p>
    <p class="note"><a href="/">Back to the webinar</a></p>
</x-layout>
