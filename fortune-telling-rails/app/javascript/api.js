// Shared by the three pages: amounts, and requests to /api with Rails' CSRF token.

/** An amount in the smallest unit of its currency, written out (cents for usd, yen for jpy). */
export function money(minor, currency) {
    const f = new Intl.NumberFormat([], { style: 'currency', currency });
    return f.format(minor / 10 ** (f.resolvedOptions().maximumFractionDigits ?? 2));
}

// csrf_meta_tags puts the token in the page; Rails checks it on every POST and DELETE.
let csrf = document.querySelector('meta[name="csrf-token"]')?.content ?? '';

/** Signing in or out starts a new session, with a new token. */
export function setCsrf(token) {
    if (token) csrf = token;
}

export async function api(path, init = {}) {
    const res = await fetch(path, {
        ...init,
        headers: {
            accept: 'application/json',
            'x-csrf-token': csrf,
            ...(init.body ? { 'content-type': 'application/json' } : {}),
        },
    });
    const body = res.status === 204 ? {} : await res.json().catch(() => ({}));
    return { res, body };
}
