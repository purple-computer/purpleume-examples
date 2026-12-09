<x-layout title="Consultant" script="resources/js/consultant.js">
    <p id="error" role="alert"></p>
    {{-- A mock sign-in with one passcode (CONSULTANT_PASSCODE). Use your real sign-in instead. --}}
    <form id="sign-in" hidden>
        <label>Passcode <input id="passcode" type="password" autocomplete="current-password" required></label>
        <button>Sign in</button>
    </form>
    <div id="signed-in" hidden>
        <h2>Publish a slot</h2>
        <form id="add-slot">
            <label>Start <input id="start" type="datetime-local" required></label>
            <label>Minutes <input id="minutes" type="number" min="15" max="120" step="5" value="30" required></label>
            <label>Price <input id="price" type="number" min="0.5" max="1000" step="0.01" value="30.00" required></label>
            <button>Publish</button>
        </form>
        <h2>Your slots</h2>
        <p id="none">No slots yet.</p>
        <ul id="slots" class="slots"></ul>
        <p class="footer"><button type="button" id="sign-out">Sign out</button></p>
    </div>
</x-layout>
