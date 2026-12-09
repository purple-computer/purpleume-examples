// The tutor's start page: sign in with the passcode, Open a lesson, sign out.
const $ = (selector) => document.querySelector(selector);
const show = (text) => { $('#status').textContent = text; };

async function post(path, body, method = 'POST') {
  const res = await fetch(path, {
    method,
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? data.message ?? `HTTP ${res.status}`);
  return data;
}

$('#sign-in')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await post('/api/tutor/session', { passcode: $('#passcode').value, name: $('#tutor-name').value });
    location.reload();
  } catch (err) {
    show(err.message);
  }
});

$('#open-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const { url } = await post('/api/lessons', {});
    location.href = url;
  } catch (err) {
    show(err.message);
  }
});

$('#sign-out')?.addEventListener('click', async () => {
  await post('/api/tutor/session', undefined, 'DELETE').catch(() => {});
  location.reload();
});
