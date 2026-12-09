// Django's CSRF protection stays on: every POST sends the csrftoken cookie's
// value in the X-CSRFToken header.
const csrf = () => document.cookie.split('; ').find((c) => c.startsWith('csrftoken='))?.split('=')[1] ?? '';

export async function post(path, body, extra = {}) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrftoken': csrf() },
    body: JSON.stringify(body ?? {}),
    credentials: 'same-origin',
    ...extra,
  });
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}
