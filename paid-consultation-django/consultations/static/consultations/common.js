// Shared by the pages: requests with Django's CSRF token, and how times and prices look.

export const $ = (id) => document.getElementById(id);

// Django's CSRF protection stays on: requests that change something carry the csrftoken cookie's value.
const csrf = () => document.cookie.split('; ').find((c) => c.startsWith('csrftoken='))?.split('=')[1] ?? '';

export function send(method, path, data) {
  return fetch(path, {
    method,
    headers: { 'X-CSRFToken': csrf(), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data),
    credentials: 'same-origin',
  });
}

export async function errorOf(res) {
  return (await res.json().catch(() => ({}))).error ?? `The server answered ${res.status}.`;
}

export function showError(text) {
  $('error').textContent = text;
  $('error').hidden = !text;
}

export function formatTime(ms) {
  return new Date(ms).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function price(cents, currency) {
  return new Intl.NumberFormat([], { style: 'currency', currency }).format(cents / 100);
}

export const minutesOf = (slot) => Math.round((slot.end - slot.start) / 60_000);
