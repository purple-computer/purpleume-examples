// The join form (attendees) and the presenters' sign-in. The server keeps
// who this is in Rails' session cookie; the webinar page at / then knows.
const $ = (selector) => document.querySelector(selector);

async function post(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      // Rails checks this on every POST (protect_from_forgery).
      'x-csrf-token': document.querySelector('meta[name="csrf-token"]')?.content,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? data.message ?? `HTTP ${res.status}`);
  return data;
}

function onSubmit(form, send) {
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await send();
      location.href = '/';
    } catch (err) {
      $('#error').textContent = err.message;
    }
  });
}

onSubmit($('#join-form'), () => post('/api/attendee', { name: $('#name').value }));
onSubmit($('#sign-in'), () => post('/api/presenter/session', { name: $('#presenter-name').value, passcode: $('#passcode').value }));
