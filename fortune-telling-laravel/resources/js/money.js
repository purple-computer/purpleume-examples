/** An amount in the smallest unit of its currency, written out (cents for usd, yen for jpy). */
export function money(minor, currency) {
    const f = new Intl.NumberFormat([], { style: 'currency', currency });
    return f.format(minor / 10 ** (f.resolvedOptions().maximumFractionDigits ?? 2));
}

export async function api(path, init = {}) {
    const res = await fetch(path, {
        ...init,
        headers: { accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
    });
    const body = res.status === 204 ? {} : await res.json().catch(() => ({}));
    return { res, body };
}
