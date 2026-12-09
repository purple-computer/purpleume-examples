@props(["title", "script" => null, "noindex" => true])
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    @if ($noindex)
    <meta name="robots" content="noindex">
    @endif
    <title>{{ $title }}</title>
    @vite(array_filter(["resources/css/app.css", $script]))
</head>
<body>
    <h1>{{ $title }}</h1>
    {{ $slot }}
</body>
</html>
