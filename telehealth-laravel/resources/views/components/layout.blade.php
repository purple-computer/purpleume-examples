@props(["title", "script" => null])
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex">
    <title>{{ $title }}</title>
    @vite(array_filter(["resources/css/app.css", $script]))
</head>
<body>
    <h1>{{ $title }}</h1>
    {{ $slot }}
</body>
</html>
