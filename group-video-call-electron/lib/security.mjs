// The rules the main process applies to the renderer, kept apart from
// Electron so that they can be tested with node --test.
import { isAbsolute, join, normalize, relative, sep } from 'node:path';

/** The app's own pages are served from app://bundle/ (see main.mjs). */
export const APP_SCHEME = 'app';
export const APP_HOST = 'bundle';

/** Permissions the page needs: camera and microphone, screen capture, and copying a link. */
const ALLOWED_PERMISSIONS = new Set(['media', 'display-capture', 'clipboard-sanitized-write']);

/** True for a URL or an origin of the app's own pages. */
export function isAppUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === `${APP_SCHEME}:` && u.host === APP_HOST;
  } catch {
    return false;
  }
}

/** Those permissions for the app's own pages; nothing else, for nobody else. */
export function permissionAllowed(permission, url) {
  return ALLOWED_PERMISSIONS.has(permission) && isAppUrl(url);
}

// The only folders the app:// protocol serves: the pages, and the browser SDK.
const SERVED = ['renderer', join('node_modules', '@purpleume', 'rtc', 'dist')];

/** The file for an app://bundle/ URL, or null when it is outside the served folders. */
export function fileFor(appDir, url) {
  if (!isAppUrl(url)) return null;
  const path = normalize(decodeURIComponent(new URL(url).pathname).replace(/^\/+/, ''));
  if (!path || isAbsolute(path) || path.startsWith('..')) return null;
  if (!SERVED.some((dir) => path === dir || path.startsWith(dir + sep))) return null;
  const file = join(appDir, path);
  return relative(appDir, file).startsWith('..') ? null : file;
}

/** The renderer's settings: isolated from Node.js, sandboxed, with only the preload's API. */
export function webPreferences(preload) {
  return { preload, contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true };
}

/** What the picker shows of each desktopCapturer source. */
export function sourcesForPicker(sources) {
  return sources.map((s) => ({
    id: s.id,
    name: s.name,
    kind: s.id.startsWith('screen:') ? 'screen' : 'window',
    thumbnail: s.thumbnail?.isEmpty?.() ? '' : (s.thumbnail?.toDataURL?.() ?? ''),
  }));
}
