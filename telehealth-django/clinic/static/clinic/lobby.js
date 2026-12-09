// Refreshes the lobby's list every 3 seconds with the HTML that
// clinic/_lobby_list.html renders on the server, so a patient who checks in
// appears without reloading. The Admit buttons are plain form posts.
const lobby = document.querySelector('#lobby');

setInterval(async () => {
  if (document.hidden) return;
  const res = await fetch(lobby.dataset.url, { headers: { accept: 'text/html' }, credentials: 'same-origin' });
  // Signed out (redirected to the login page): leave the list as it is.
  if (res.ok && !res.redirected) lobby.innerHTML = await res.text();
}, 3000);
