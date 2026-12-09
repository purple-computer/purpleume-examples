<x-layout title="Book a video consultation" script="resources/js/home.js" :noindex="false">
    <p id="error" role="alert"></p>
    <p id="empty" hidden>No free times right now. Come back later.</p>
    <ul id="slots" class="slots"></ul>
    <form id="book" class="book" hidden>
        <p id="chosen"></p>
        <label>Your name <input id="name" maxlength="60" required></label>
        <button id="pay">Pay and book</button>
        <button type="button" id="cancel">Cancel</button>
    </form>
    <p class="footer"><a href="/consultant">Consultant sign-in</a></p>
</x-layout>
