<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Live shopping</title>
  @vite(['resources/css/app.css', 'resources/js/show.js'])
</head>
<body>
  <main id="start">
    <h1>Live shopping</h1>
    <form id="join-form" class="join">
      <label>Your name <input id="name" required maxlength="40" autocomplete="name"></label>
      <label>Host passcode <input id="passcode" type="password" placeholder="leave empty to watch"></label>
      <button id="join">Join</button>
    </form>
    <p id="error" role="alert"></p>
  </main>

  <main id="show" hidden>
    <p role="status"><span id="status">Connecting...</span> <span id="watching"></span> <span id="note" class="note"></span></p>
    <div class="layout">
      <section class="player">
        <video id="video" playsinline muted hidden></video>
        <div id="no-video" class="no-video">The show starts soon</div>
        <div id="audio" hidden></div>
        <p id="pinned" class="pinned" hidden>Pinned: <b id="pinned-from"></b> <span id="pinned-text"></span></p>
        <div id="card" class="card" hidden>
          <b id="card-name"></b> <span id="card-price"></span> <span id="card-stock" class="stock"></span>
          <button id="buy" hidden>Buy</button>
        </div>
        {{-- A sheet over the video: the stream keeps playing behind it. --}}
        <div id="sheet" class="sheet" role="dialog" aria-label="Checkout" hidden>
          <p id="sheet-text"></p>
          <button id="confirm">Place order (demo)</button> <button id="cancel">Cancel</button>
        </div>
        <button id="play" hidden>Play sound</button>
      </section>

      <aside>
        <section id="studio" aria-label="Products" hidden>
          <h2>Today's products</h2>
          <ul id="products">
            @foreach ($products as $product)
              <li>{{ $product['name'] }} <button data-product="{{ $product['id'] }}">Show now</button></li>
            @endforeach
          </ul>
        </section>
        <section aria-label="Comments">
          <h2>Comments</h2>
          <ol id="comments"></ol>
          <form id="comment">
            <input id="comment-text" maxlength="200" placeholder="Say something" aria-label="Comment" disabled>
            <button id="send" disabled>Send</button>
          </form>
        </section>
      </aside>
    </div>
  </main>
</body>
</html>
