// Meeting links: groupcall://m/<id>. The system opens the app with the link
// (in the command line on Windows and Linux, as an open-url event on macOS).

export const SCHEME = 'groupcall';
const ID = /^[a-km-np-z2-9]{10}-[0-9a-f]{12}$/;

/**
 * The meeting id in a link, or in anything that ends with /m/<id> or is the
 * id itself (what people paste). Null when there is none.
 */
export function meetingFromLink(text) {
  if (typeof text !== 'string') return null;
  const value = text.trim();
  if (ID.test(value)) return value;
  const m = value.match(/\/m\/([^/?#\s]+)\/?(?:[?#].*)?$/);
  return m && ID.test(m[1]) ? m[1] : null;
}

/** The meeting id in a command line: the first groupcall:// argument. */
export function meetingFromArgs(argv) {
  const link = argv.find((a) => typeof a === 'string' && a.startsWith(`${SCHEME}://`));
  return link ? meetingFromLink(link) : null;
}
