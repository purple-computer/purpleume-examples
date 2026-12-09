// Times are stored in UTC and shown in this computer's time zone.
export function formatTime(ms) {
    return new Date(ms).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function price(cents, currency) {
    return new Intl.NumberFormat([], { style: 'currency', currency }).format(cents / 100);
}

export function duration(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (h > 0) return `${h} h ${m} min`;
    if (m > 0) return `${m} min ${s % 60} s`;
    return `${s % 60} s`;
}
