<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Dating app video call</title>
    @vite(['resources/css/app.css'])
</head>
<body>
<main>
    <h1>Dating app video call</h1>
    {{-- A stand-in for your sign-in: anyone can be anyone. --}}
    <p>Sign in as one of the two made-up users. Open the page again in a private window and sign in as the other.</p>
    <form method="post" action="/sign-in" class="users">
        @foreach ($users as $id => $userName)
            <button name="user" value="{{ $id }}">Sign in as {{ $userName }}</button>
        @endforeach
    </form>
</main>
</body>
</html>
