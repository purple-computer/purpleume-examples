// The host's page: the passcode creates a meeting link.
const $ = (id) => document.getElementById(id);

$('create-form').onsubmit = async (event) => {
  event.preventDefault();
  $('note').textContent = '';
  const res = await fetch('/api/meetings', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ passcode: $('passcode').value }),
  });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) return void ($('note').textContent = answer.error ?? answer.message ?? `The server answered ${res.status}.`);
  const link = new URL(answer.path, location.href).href;
  $('meeting-link').href = $('open').href = link;
  $('meeting-link').textContent = link;
  $('create-form').hidden = true;
  $('result').hidden = false;
};
