<x-layout title="Attendance of {{ $room }}">
    <h1>Attendance of {{ $room }}</h1>
    <p class="note">From the participant.joined and participant.left webhooks. <a href="/">Back to the webinar</a></p>
    <table id="attendance">
        <thead><tr><th>Name</th><th>First joined</th><th>Minutes</th><th></th></tr></thead>
        <tbody>
            @forelse ($attendees as $a)
                <tr><td>{{ $a['name'] !== '' ? $a['name'] : $a['identity'] }}</td><td>{{ gmdate('Y-m-d H:i', $a['firstJoined']) }} UTC</td><td>{{ (int) round($a['seconds'] / 60) }}</td><td>{{ $a['present'] ? 'here now' : '' }}</td></tr>
            @empty
                <tr><td colspan="4">Nothing yet. Set up the webhook endpoint (see the README).</td></tr>
            @endforelse
        </tbody>
    </table>
</x-layout>
