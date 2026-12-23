#!/usr/bin/env node
// Builds catalog/samples.json: the list of every purpleUMe example, the ones
// with code in this repository and the ones described by an overview only.
//
//   node catalog/build.mjs           write catalog/samples.json
//   node catalog/build.mjs --check   fail if samples.json is not what this script writes
//
// The entries below are the source. Titles, descriptions and search keywords
// come from the overviews (catalog/overviews/<name>.json) when one exists.
// The purpleUMe site (purpleUme-go, scripts/site) keeps a copy of this
// directory; scripts/site/examples-sync.mjs copies it and checks the copy.

import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OVERVIEWS = join(HERE, 'overviews');
// An example has code when its folder (with a README) is in this repository.
const hasCode = (name) => existsSync(join(HERE, '..', name, 'README.md'));

// --- categories --------------------------------------------------------------

// Six categories on the site. The entries below still say "recipe" and
// "migration": a recipe is shown in the framework category, on the page of the
// example of its stack (host below), and a migration in the integration one.
export const CATEGORIES = [
  { id: 'use-case', en: 'Use cases', ja: '用途別' },
  { id: 'framework', en: 'Frameworks, apps and recipes', ja: 'フレームワーク・アプリ・レシピ' },
  { id: 'server', en: 'Server languages and APIs', ja: 'サーバーの言語・API' },
  { id: 'ai', en: 'AI', ja: 'AI' },
  { id: 'media', en: 'Media, IoT and broadcast', ja: 'メディア・IoT・配信' },
  { id: 'integration', en: 'Integrations and migration', ja: '連携・乗り換え' },
];
const CATEGORY_OF = { recipe: 'framework', migration: 'integration' };

// The example whose page lists the recipes of a stack ("Recipes for this
// stack"). Used only when that example has code.
const RECIPE_HOST = {
  vanilla: 'quickstart',
  react: 'react',
  nextjs: 'nextjs',
  vue: 'vue',
  node: 'token-node-express',
  python: 'python-fastapi',
  go: 'go',
  php: 'php',
};

// --- stacks -------------------------------------------------------------------
// kind decides where the sample deploys (deployOf below).

const STACKS = {
  nextjs: { label: 'Next.js', kind: 'next' },
  react: { label: 'React', kind: 'front' },
  vue: { label: 'Vue', kind: 'front' },
  nuxt: { label: 'Nuxt', kind: 'front' },
  sveltekit: { label: 'SvelteKit', kind: 'front' },
  angular: { label: 'Angular', kind: 'front' },
  remix: { label: 'Remix', kind: 'front' },
  astro: { label: 'Astro', kind: 'front' },
  solid: { label: 'SolidJS', kind: 'front' },
  preact: { label: 'Preact', kind: 'front' },
  lit: { label: 'Lit', kind: 'front' },
  vanilla: { label: 'JavaScript', kind: 'static' },
  htmx: { label: 'htmx', kind: 'server' },
  ionic: { label: 'Ionic (Capacitor)', kind: 'mobile' },
  expo: { label: 'Expo', kind: 'mobile' },
  'react-native': { label: 'React Native', kind: 'mobile' },
  flutter: { label: 'Flutter', kind: 'mobile' },
  swiftui: { label: 'SwiftUI', kind: 'mobile' },
  uikit: { label: 'UIKit', kind: 'mobile' },
  compose: { label: 'Jetpack Compose', kind: 'mobile' },
  'android-views': { label: 'Android (Views)', kind: 'mobile' },
  electron: { label: 'Electron', kind: 'desktop' },
  tauri: { label: 'Tauri', kind: 'desktop' },
  node: { label: 'Node.js', kind: 'fn' },
  express: { label: 'Express', kind: 'server' },
  python: { label: 'Python', kind: 'fn' },
  fastapi: { label: 'FastAPI', kind: 'server' },
  flask: { label: 'Flask', kind: 'server' },
  django: { label: 'Django', kind: 'server' },
  go: { label: 'Go', kind: 'server' },
  php: { label: 'PHP', kind: 'server' },
  laravel: { label: 'Laravel', kind: 'server' },
  rails: { label: 'Ruby on Rails', kind: 'server' },
  sinatra: { label: 'Ruby (Sinatra)', kind: 'server' },
  spring: { label: 'Spring Boot', kind: 'server' },
  ktor: { label: 'Kotlin (Ktor)', kind: 'server' },
  aspnet: { label: 'ASP.NET Core', kind: 'server' },
  rust: { label: 'Rust (axum)', kind: 'server' },
  deno: { label: 'Deno', kind: 'server' },
  bun: { label: 'Bun', kind: 'server' },
  phoenix: { label: 'Elixir (Phoenix)', kind: 'server' },
  'cloudflare-workers': { label: 'Cloudflare Workers', kind: 'own-host' },
  'aws-lambda': { label: 'AWS Lambda', kind: 'own-host' },
  'cloud-run': { label: 'Google Cloud Run', kind: 'own-host' },
  curl: { label: 'curl', kind: 'none' },
  'go-rtc': { label: 'Go (participant)', kind: 'participant' },
  'python-rtc': { label: 'Python (participant)', kind: 'participant' },
  ffmpeg: { label: 'FFmpeg', kind: 'ffmpeg' },
  gstreamer: { label: 'GStreamer', kind: 'ffmpeg' },
  obs: { label: 'OBS Studio', kind: 'none' },
  device: { label: 'Raspberry Pi / Jetson', kind: 'none' },
  wordpress: { label: 'WordPress', kind: 'none' },
  nocode: { label: 'No-code', kind: 'none' },
  bot: { label: 'Node.js (bot)', kind: 'server' },
};

// DEPLOY_OVERRIDE: samples whose server is not what their stack suggests.
// recipe-active-speaker-flutter: a long-lived Go service with WebSockets.
// The web servers below have render.yaml (or nothing besides Vercel), no railway.json.
const DEPLOY_OVERRIDE = {
  'recipe-active-speaker-flutter': { primary: 'railway', also: [], part: 'token-server' },
  // Mobile apps that use a web sample's server unchanged: that server's hosts.
  'random-voice-chat-expo': { primary: 'vercel', also: ['render'], part: 'token-server' },
  'random-voice-chat-react-native': { primary: 'vercel', also: ['render'], part: 'token-server' },
  'group-video-call-expo': { primary: 'vercel', also: ['render'], part: 'token-server' },
  'group-video-call-react-native': { primary: 'vercel', also: ['render'], part: 'token-server' },
  'fan-meeting-expo': { primary: 'vercel', also: ['render'], part: 'token-server' },
  'fan-meeting-react-native': { primary: 'vercel', also: ['render'], part: 'token-server' },
  'telehealth-expo': { primary: 'vercel', also: ['render'], part: 'token-server' },
  'telehealth-react-native': { primary: 'vercel', also: ['render'], part: 'token-server' },
  'audio-rooms-expo': { primary: 'vercel', also: ['render'], part: 'token-server' },
  'audio-rooms': { primary: 'vercel', also: ['render'], part: 'token-server' },
  'fortune-telling-react-native': { primary: 'vercel', also: ['render'], part: 'token-server' },
  'live-commerce-react-native': { primary: 'vercel', also: ['render'], part: 'token-server' },
  'watch-party-react-native': { primary: 'vercel', also: ['render'], part: 'token-server' },
  'random-chat-expo': { primary: 'vercel', also: [], part: 'token-server' },
  'random-chat-react-native': { primary: 'vercel', also: [], part: 'token-server' },
  'live-stage-react-native': { primary: 'vercel', also: [], part: 'token-server' },
  'online-class-react-native': { primary: 'vercel', also: [], part: 'token-server' },
  'paid-consultation-react-native': { primary: 'vercel', also: [], part: 'token-server' },
};

// deployOf: where a sample of this kind deploys best (plan section 5-3).
// null: no deploy button (mobile app bodies, devices, other hosts).
function deployOf(stack, { redis = false, multi = false } = {}) {
  const kind = STACKS[stack].kind;
  if (multi) return { primary: 'railway', also: ['render'] };
  switch (kind) {
    case 'next':
      return redis ? { primary: 'vercel', also: ['railway'] } : { primary: 'vercel', also: ['render'] };
    case 'front':
    case 'static':
      return { primary: 'vercel', also: ['render'] };
    case 'fn':
      return { primary: 'vercel', also: ['railway'] };
    case 'mobile':
    case 'desktop':
      // The app runs on the device; its token server deploys.
      return { primary: 'vercel', also: ['railway'], part: 'token-server' };
    case 'server':
      return { primary: 'render', also: ['railway'] };
    case 'participant':
    case 'ffmpeg':
      return { primary: 'railway', also: ['render'] };
    default:
      return null;
  }
}

// --- entries ------------------------------------------------------------------
// [name, stack, brief, options]. brief: what the sample is, for the writers of
// the overviews (not shown on the site).

const E = [];
const add = (category, name, stack, brief, opts = {}) => {
  if (!STACKS[stack]) throw new Error(`${name}: unknown stack ${stack}`);
  E.push({ category, name, stack, brief, ...opts });
};

// Existing samples with code (status "code").
const existing = (category, name, stack, brief, opts = {}) => add(category, name, stack, brief, { ...opts, existing: true });
existing('use-case', 'random-chat', 'nextjs', 'Random one-to-one video chat with matching, Next, Report, text chat and moderation.', { redis: true });
existing('use-case', 'live-stage', 'nextjs', 'Live stream where viewers raise a hand and the host brings them on stage; go live from the browser or OBS.', { redis: true });
existing('use-case', 'online-class', 'nextjs', 'Online class: teacher with camera and screen share, students raise hands and are allowed to speak, chat.', { redis: true });
existing('use-case', 'paid-consultation', 'nextjs', 'Paid 1:1 video consultation with slots, Stripe Checkout and a room per booking.', { redis: true });
existing('use-case', 'dating-call', 'nextjs', 'Video calls inside a dating app: ringing, accept/decline, call, report and moderation.', { redis: true });
existing('framework', 'quickstart', 'node', 'Two browser tabs in a call: a Node.js token server and one web page.');
existing('framework', 'nextjs', 'nextjs', 'Video call in the Next.js App Router with a token Route Handler and a webhook receiver.');
existing('framework', 'react', 'react', 'Video call with the hooks and components of @purpleume/react (Vite).');
existing('framework', 'flutter', 'flutter', 'Video call in a Flutter app on Android and iOS with a local token server.');
existing('framework', 'react-native', 'react-native', 'Video call in a React Native app on Android and iOS with a local token server.');
existing('server', 'python-fastapi', 'fastapi', 'Quickstart call with a FastAPI token endpoint and webhook receiver.');
existing('server', 'go', 'go', 'Quickstart call with a Go net/http token endpoint and webhook receiver in one binary.');
existing('server', 'php', 'php', 'Quickstart call with plain PHP on the built-in server: token endpoint and webhook receiver.');
existing('server', 'webhooks', 'node', 'Webhook receiver: signature check on the raw body, de-duplication, catch-up from GET /v1/events.');
existing('ai', 'python-voice-agent', 'python-rtc', 'AI voice agent that joins a room from the server and talks back (echo or an OpenAI-style API).');
existing('media', 'obs-broadcast', 'obs', 'Broadcast from OBS over WHIP and watch in the browser with a viewer token.');
existing('media', 'whep-viewer', 'vanilla', 'Watch a room with plain RTCPeerConnection over WHEP, no SDK.');
existing('media', 'go-recorder', 'go-rtc', 'Records each track to its own file on your server with a Go participant.');
existing('integration', 'wordpress-plugin', 'wordpress', 'WordPress plugin: a block and a shortcode that put a purpleUMe room on a page, with a REST token endpoint and a webhook receiver.');

// Use cases (Next.js unless stated).
const uc = (name, brief, stack = 'nextjs', opts) => add('use-case', name, stack, brief, opts);
uc('telehealth', 'Online clinic visits: the patient waits until the clinician admits them (the app mints the token only after admitting); no medical compliance claims.');
uc('fortune-telling', 'Pay-per-minute video readings: minutes counted from participant.joined/left webhooks, billing per minute.');
uc('support-widget', 'Video customer support widget pasted into any website with one script tag; agents answer from a console.', 'vanilla');
uc('live-commerce', 'Live shopping: host streams, product cards pushed to viewers with messages, buy button.');
uc('audio-rooms', 'Audio-only rooms with speakers and listeners (maxResolution audio); promoting a listener means a new token.', 'react-native');
uc('webinar', 'Webinar with a few presenters and Q&A over messages; large audiences on higher plans.');
uc('tutoring-whiteboard', 'One-to-one tutoring with a shared whiteboard synchronised over messages.', 'react');
uc('job-interview', 'Video job interviews with evaluation notes; recording done by a Go participant program you run.');
uc('podcast-recorder', 'Remote podcast recording: each speaker recorded to its own audio file by a Go participant.', 'go-rtc');
uc('real-estate-tour', 'Remote property viewing with the phone rear camera.', 'react-native');
uc('paid-live-ticket', 'Ticketed paid live stream: Stripe payment, then a viewer token.');
uc('watch-party', 'Watch a video together with faces on: playback position synchronised over messages.', 'react');
uc('remote-assist', 'Remote field assistance: technician camera plus arrows drawn by the expert, sent as messages.', 'react-native');
uc('online-proctoring', 'Online exam proctoring with camera and screen share (web).', 'react');
uc('fitness-class', 'Online fitness class: instructor on stage, participants in a grid.', 'flutter');
uc('language-exchange', 'Language exchange matching by language pair with a timer.');
uc('random-chat-react-native', 'The random chat app on phones with React Native, using the random-chat server.', 'react-native');
uc('random-chat-flutter', 'The random chat app on phones with Flutter.', 'flutter');
uc('random-voice-chat', 'Anonymous random voice-only calls (maxResolution audio).');
uc('dating-call-react-native', 'Dating app calls on phones with an in-app ringing screen built by the app (the SDK has no CallKit).', 'react-native');
uc('moderation-live-demo', 'A page that shows automatic video moderation acting on a camera (blur, block) and the events it sends.', 'react');
uc('moderation-admin', 'Admin console for moderation: list incidents from the REST API, look at them, ban participants.');
uc('moderation-alerts', 'Send moderation.flagged webhooks to Slack or Discord.', 'node');
uc('report-and-ban', 'User reports collected by the app, reviewed, then ban through the REST API.');
uc('moderation-presets', 'Moderation settings per kind of app (random chat, broadcast, class) with PATCH /v1/moderation/settings.', 'node');
uc('group-video-call', 'Group video meeting with a grid, active speaker and screen share.');
uc('virtual-office', 'Always-on virtual office: one room per team, drop in and out.');
uc('study-together', 'Study-with-me rooms: cameras on, microphones off, a shared timer over messages.');
uc('office-hours', 'Office hours queue: students wait in line, the teacher calls the next one into a 1:1 room.');
uc('town-hall', 'Company town hall: leadership on stage, employees watch and send questions.');
uc('live-auction', 'Live auction: auctioneer on video, bids sent as messages and checked by the server.');
uc('fan-meeting', 'Online meet-and-greet: timed 1:1 calls between a talent and fans in a queue.');
uc('music-lessons', 'Online music lessons: high-quality audio settings and a teacher camera on the instrument.');
uc('cooking-class', 'Cooking class with two cameras for the instructor (face and counter).');
uc('coaching-session', 'Paid coaching sessions with booking and session notes.');
uc('legal-consultation', 'Online legal consultation booking with a private room per appointment.');
uc('interpreter-on-demand', 'Human interpreter joins a call on demand as a third participant.');
uc('sign-language-relay', 'Video call where a sign-language interpreter joins, with a pinned interpreter view.');
uc('family-call-kiosk', 'Tablet kiosk that lets an older family member answer video calls with one tap.', 'react');
uc('insurance-video-inspection', 'Claims inspection: the customer shows damage with the phone camera, the adjuster takes snapshots.', 'react-native');
uc('car-walkaround', 'Dealer video walkaround of a car for a remote buyer.', 'react-native');
uc('hotel-concierge', 'Hotel concierge video desk reachable from a QR code in the room.');
uc('museum-live-tour', 'Live museum tour: guide with a phone camera, visitors watch and ask questions.');
uc('travel-live-tour', 'Live travel tour streamed from a phone outdoors to paying viewers.', 'react-native');
uc('call-in-show', 'Call-in show: the host brings callers from a queue on air.');
uc('ama-live', 'Live Q&A (AMA): viewers send questions, a moderator picks them.');
uc('community-voice-channels', 'Community voice channels like a chat server: always-open audio rooms.');
uc('game-lobby-video', 'Video chat in a game lobby before a match.', 'react');
uc('esports-casting', 'Two casters commentate together over a game feed broadcast via WHIP.');
uc('parent-teacher-meetings', 'Parent-teacher meeting scheduler with back-to-back 10-minute rooms.');
uc('job-fair-booths', 'Virtual job fair: company booths with a queue and 1:1 talks.');
uc('virtual-event-booths', 'Virtual event with sponsor booths and a main stage.');
uc('online-salon', 'Membership community with live sessions for members only.');
uc('wedding-livestream', 'Private wedding livestream for invited guests with a guest book in chat.');
uc('tech-support-screen-share', 'Remote IT support: the customer shares the screen (web), the agent guides by voice.', 'react');

// Frameworks: a 1:1 call in each stack.
const fw = (name, stack, brief) => add('framework', name, stack, brief);
fw('vanilla-cdn', 'vanilla', 'A video call in one HTML file loaded from a CDN, no build step.');
fw('vue', 'vue', 'Video call in Vue 3 with composables.');
fw('nuxt', 'nuxt', 'Video call in Nuxt 3 with a server route that mints tokens.');
fw('sveltekit', 'sveltekit', 'Video call in SvelteKit with a +server.ts token endpoint.');
fw('angular', 'angular', 'Video call in Angular with a service wrapping the room.');
fw('astro', 'astro', 'Video call island in an Astro site with an API endpoint for tokens.');
fw('remix', 'remix', 'Video call in Remix (React Router) with a loader/action for tokens.');
fw('solid', 'solid', 'Video call in SolidJS with signals.');
fw('preact', 'preact', 'Small video call page in Preact.');
fw('htmx', 'htmx', 'Server-rendered pages with htmx; the call itself in a small script.');
fw('lit', 'lit', 'A <video-room> web component built with Lit.');
fw('vite-vanilla-ts', 'vanilla', 'Video call in plain TypeScript with Vite.');
fw('nextjs-pages-router', 'nextjs', 'Video call in the Next.js Pages Router with an API route for tokens.');
fw('ionic-capacitor', 'ionic', 'Video call in an Ionic/Capacitor app using the Web SDK in the WebView.');
fw('expo', 'expo', 'Video call in Expo with a development build (the SDK has native code).');
fw('swiftui', 'swiftui', 'Video call in SwiftUI with the iOS SDK.');
fw('uikit', 'uikit', 'Video call in UIKit with the iOS SDK.');
fw('jetpack-compose', 'compose', 'Video call in Jetpack Compose with the Android SDK.');
fw('android-views', 'android-views', 'Video call in an Android app with XML views.');
fw('electron', 'electron', 'Desktop video call app in Electron.');
fw('tauri', 'tauri', 'Desktop video call app in Tauri.');
fw('bun-server', 'bun', 'Token server and page served by Bun.');
fw('deno-fresh', 'deno', 'Video call in Deno Fresh.');

// Frameworks: use cases ported to other stacks.
const PORTS = {
  'random-chat': ['nuxt', 'sveltekit', 'angular', 'remix', 'laravel', 'rails', 'django', 'express', 'expo', 'swiftui', 'compose'],
  'dating-call': ['flutter', 'expo', 'swiftui', 'compose', 'laravel', 'rails', 'django', 'nuxt'],
  'live-stage': ['nuxt', 'sveltekit', 'angular', 'laravel', 'rails', 'django', 'express', 'flutter', 'react-native'],
  'online-class': ['nuxt', 'sveltekit', 'angular', 'laravel', 'rails', 'django', 'express', 'flutter', 'react-native'],
  'paid-consultation': ['nuxt', 'sveltekit', 'laravel', 'rails', 'django', 'express', 'flutter', 'react-native'],
  telehealth: ['nuxt', 'sveltekit', 'angular', 'laravel', 'rails', 'django', 'express', 'flutter', 'react-native', 'expo', 'swiftui', 'compose'],
  'fortune-telling': ['laravel', 'rails', 'django', 'nuxt', 'flutter', 'react-native'],
  'support-widget': ['laravel', 'rails', 'django', 'express'],
  'audio-rooms': ['flutter', 'expo', 'swiftui', 'compose', 'nuxt', 'sveltekit', 'nextjs'],
  webinar: ['nuxt', 'sveltekit', 'angular', 'laravel', 'rails', 'django'],
  'group-video-call': ['nuxt', 'sveltekit', 'angular', 'remix', 'laravel', 'rails', 'django', 'express', 'flutter', 'react-native', 'expo', 'swiftui', 'compose', 'electron'],
  'live-commerce': ['nuxt', 'sveltekit', 'laravel', 'react-native', 'flutter'],
  'tutoring-whiteboard': ['nuxt', 'sveltekit', 'angular', 'laravel', 'django'],
  'job-interview': ['nuxt', 'laravel', 'rails', 'django', 'express'],
  'fan-meeting': ['nuxt', 'laravel', 'flutter', 'react-native', 'expo'],
  'random-voice-chat': ['flutter', 'react-native', 'expo', 'swiftui', 'compose'],
  'watch-party': ['nuxt', 'sveltekit', 'react-native'],
};
const SUFFIX = { compose: 'jetpack-compose', 'react-native': 'react-native', nextjs: 'nextjs' };
for (const [base, stacks] of Object.entries(PORTS)) {
  for (const stack of stacks) {
    add('framework', `${base}-${SUFFIX[stack] || stack}`, stack, `The ${base} use case built with ${STACKS[stack].label}, written the way ${STACKS[stack].label} apps are usually written.`, { portOf: base, redis: ['random-chat', 'live-stage', 'online-class', 'paid-consultation', 'dating-call'].includes(base) && stack === 'nextjs' });
  }
}

// Feature recipes: one feature, one small example.
const rc = (name, stack, brief) => add('recipe', name, stack, brief);
const RECIPES = [
  ['camera-mic-permissions', 'Ask for camera and microphone and handle denial and missing devices.', ['vanilla', 'react', 'react-native', 'flutter', 'swiftui', 'compose']],
  ['device-switch', 'Switch camera, microphone and speaker during a call.', ['vanilla', 'react', 'react-native', 'flutter', 'swiftui', 'compose']],
  ['mute-unmute', 'Mute and unmute camera and microphone and show the state of others.', ['vanilla', 'react', 'react-native', 'flutter', 'swiftui', 'compose']],
  ['screen-share', 'Share the screen in the browser.', ['vanilla', 'react']],
  ['screen-share-android', 'Share the screen from an Android app.', ['compose']],
  ['screen-share-ios-in-app', 'Share the app screen on iOS with ReplayKit in-app capture.', ['swiftui']],
  ['screen-share-with-camera', 'Show camera and shared screen side by side.', ['vanilla']],
  ['simulcast-quality', 'Pick the video layer each viewer receives (simulcast and bandwidth).', ['vanilla', 'react']],
  ['audio-only-room', 'Audio-only room with maxResolution audio.', ['vanilla', 'react-native', 'flutter', 'swiftui', 'compose']],
  ['active-speaker', 'Highlight who is speaking.', ['vanilla', 'react', 'flutter']],
  ['connection-quality', 'Show each participant\'s connection quality.', ['vanilla', 'react', 'react-native', 'flutter', 'swiftui', 'compose']],
  ['call-stats', 'Read RTT, packet loss and bitrates with getStats.', ['vanilla', 'react-native', 'flutter', 'swiftui', 'compose', 'go-rtc', 'python-rtc']],
  ['reconnection', 'Handle reconnecting and reconnected, with getToken for a fresh token.', ['vanilla', 'react', 'react-native', 'flutter', 'swiftui', 'compose']],
  ['token-refresh', 'Mint short-lived tokens and refresh them before rejoining.', ['node', 'python']],
  ['room-limits-errors', 'Handle limitExceeded, rateLimited and room-full errors in the UI.', ['vanilla']],
  ['messages-chat', 'Text chat with room messages.', ['vanilla', 'react', 'react-native', 'swiftui', 'compose']],
  ['raise-hand', 'Raise a hand with a message topic.', ['vanilla', 'react']],
  ['reactions', 'Emoji reactions over messages.', ['vanilla', 'react']],
  ['server-messages', 'Send messages to a room from your server.', ['node', 'python']],
  ['participant-list', 'Live participant list with join and leave.', ['vanilla', 'react', 'react-native', 'flutter', 'swiftui', 'compose']],
  ['kick-participant', 'Remove a participant from your server.', ['node', 'python', 'php']],
  ['ban-participant', 'Remove and ban a participant.', ['node', 'python']],
  ['remote-mute', 'Mute a participant\'s track from your server.', ['node', 'python']],
  ['rooms-rest', 'Create, list and close rooms with the REST API.', ['node', 'python', 'go']],
  ['viewer-token', 'Viewer tokens that cannot publish (publish false).', ['node']],
  ['camera-only-token', 'Tokens that allow only some sources (sources grant).', ['node']],
  ['max-resolution', 'Set maxResolution per room with the token.', ['node']],
  ['invite-links', 'Invite links that mint a token per guest.', ['nextjs']],
  ['room-per-booking', 'A room that opens at the booked time and closes at the end.', ['nextjs']],
  ['moderation-events-ui', 'Show moderation state on video tiles from SDK moderation events.', ['vanilla', 'react', 'swiftui', 'compose']],
  ['moderation-settings-api', 'Read and change moderation settings from your server.', ['node', 'python']],
  ['moderation-incidents', 'List moderation incidents from the REST API.', ['node']],
  ['webhook-dedupe', 'Process each webhook once with the event id.', ['node']],
  ['events-catch-up', 'Catch up on missed events with GET /v1/events.', ['node']],
  ['usage-api', 'Read usage from the REST API for your own dashboard.', ['node', 'python']],
  ['free-tier-alert', 'React to usage.free_tier_threshold webhooks.', ['node']],
  ['regions-rtt', 'List regions and measure round trip time before joining.', ['vanilla']],
  ['network-precheck', 'Pre-call check: camera, microphone and network before joining.', ['vanilla', 'react']],
  ['picture-in-picture', 'Keep the call visible in picture-in-picture.', ['vanilla']],
  ['grid-layout', 'Responsive video grid for any number of participants.', ['vanilla', 'react', 'react-native', 'flutter']],
  ['spotlight-layout', 'Pin one participant big and the rest small.', ['vanilla']],
  ['local-recording', 'Record your own view in the browser with MediaRecorder.', ['vanilla']],
  ['audio-constraints', 'Noise suppression, echo cancellation and music mode with browser constraints.', ['vanilla']],
  ['push-to-talk', 'Push-to-talk microphone.', ['vanilla', 'react-native']],
  ['autoplay-unlock', 'Handle autoplay blocking in browsers.', ['vanilla']],
  ['background-android', 'Keep a call alive in the background on Android with the foreground service.', ['compose']],
  ['ios-audio-session', 'Manage the iOS audio session yourself (manageSession false).', ['swiftui']],
  ['captions-display', 'Show live captions sent as transcript messages.', ['react']],
  ['participant-metadata', 'Show names and roles from the identity in the token.', ['node']],
  ['call-ended-reasons', 'Tell the user why the call ended: kicked, room closed, connection lost.', ['vanilla', 'react']],
  ['private-rooms', 'Rooms only members can join: check membership before minting.', ['nextjs']],
];
for (const [base, brief, stacks] of RECIPES) {
  for (const stack of stacks) {
    const name = stacks.length === 1 ? `recipe-${base}` : `recipe-${base}-${SUFFIX[stack] || stack}`;
    rc(name, stack, brief);
  }
}

// Server languages: tokens, webhooks, REST and moderation API without or with an SDK.
const sv = (name, stack, brief) => add('server', name, stack, brief);
for (const [s, n] of [['express', 'node-express'], ['flask', 'flask'], ['django', 'django'], ['sinatra', 'ruby'], ['rails', 'rails'], ['spring', 'spring-boot'], ['ktor', 'kotlin-ktor'], ['aspnet', 'aspnet-core'], ['rust', 'rust-axum'], ['deno', 'deno'], ['bun', 'bun'], ['cloudflare-workers', 'cloudflare-workers'], ['phoenix', 'elixir-phoenix']]) {
  sv(`token-${n}`, s, `A token endpoint in ${STACKS[s].label}${['sinatra', 'rails', 'spring', 'ktor', 'aspnet', 'rust', 'deno', 'bun', 'cloudflare-workers', 'phoenix'].includes(s) ? ' without a purpleUMe SDK: POST /v1/tokens or local Ed25519 signing as described in the concepts docs' : ' with a purpleUMe server SDK'}.`);
}
sv('token-without-sdk', 'curl', 'Mint a token with curl and POST /v1/tokens, and the local signing steps for any language.');
for (const [s, n] of [['sinatra', 'ruby'], ['spring', 'java'], ['aspnet', 'csharp'], ['rust', 'rust'], ['deno', 'deno'], ['cloudflare-workers', 'cloudflare-workers'], ['phoenix', 'elixir'], ['laravel', 'laravel'], ['django', 'django']]) {
  sv(`webhook-${n}`, s, `Verify and handle purpleUMe webhooks in ${STACKS[s].label}: signature on the raw body, de-duplication, quick 2xx.`);
}
for (const [s, n] of [['node', 'node'], ['python', 'python'], ['go', 'go'], ['php', 'php'], ['sinatra', 'ruby'], ['spring', 'java'], ['aspnet', 'csharp']]) {
  sv(`rest-${n}`, s, `Manage rooms and participants with the REST API from ${STACKS[s].label}.`);
}
for (const [s, n] of [['node', 'node'], ['python', 'python'], ['go', 'go'], ['php', 'php']]) {
  sv(`moderation-api-${n}`, s, `Moderation settings and incidents from ${STACKS[s].label}.`);
}
sv('events-catchup-python', 'python', 'Catch up on missed webhook events with GET /v1/events in Python.');
sv('events-catchup-go', 'go', 'Catch up on missed webhook events with GET /v1/events in Go.');

// AI.
const ai = (name, stack, brief) => add('ai', name, stack, brief);
ai('mcp-server', 'node', 'An MCP server that lets Claude or Cursor create rooms and mint tokens with your API key (sample, run it yourself).');
ai('openai-realtime', 'python-rtc', 'OpenAI Realtime API joins a call as a participant through a Python program.');
ai('pipecat', 'python-rtc', 'purpleUMe as the transport of a Pipecat voice pipeline.');
ai('live-captions', 'python-rtc', 'Live captions: a Python participant transcribes with Whisper and sends transcript messages.');
ai('meeting-summary', 'python-rtc', 'Transcribe a meeting and write minutes with an LLM.');
ai('ai-english-partner', 'python-rtc', 'AI English conversation partner for speaking practice.');
ai('ollama-voice-agent', 'python-rtc', 'Voice agent with a local LLM through Ollama.');
ai('go-voice-agent', 'go-rtc', 'AI voice agent in Go.');
ai('gemini-live-vision', 'python-rtc', 'An AI that watches the camera and answers with Gemini Live.');
ai('ai-interpreter', 'python-rtc', 'AI interpreter: speech in one language becomes captions or speech in another.');
ai('ai-support-handoff', 'python-rtc', 'AI answers first, then hands over to a human agent in the same room.');
ai('agent-deepgram-elevenlabs', 'python-rtc', 'Voice agent with Deepgram speech-to-text and ElevenLabs speech.');
ai('ai-mock-interview', 'python-rtc', 'AI mock interviewer that asks and follows up.');
for (const [n, v] of [['faster-whisper', 'faster-whisper on your own GPU or CPU'], ['deepgram', 'Deepgram streaming'], ['assemblyai', 'AssemblyAI streaming'], ['azure', 'Azure AI Speech'], ['google', 'Google Cloud Speech-to-Text']]) {
  ai(`captions-${n}`, 'python-rtc', `Live captions with ${v}, sent as transcript messages.`);
}
for (const [n, v] of [['claude', 'Claude (Anthropic API)'], ['gemini', 'Gemini API'], ['groq', 'Groq'], ['qwen', 'a Qwen model behind an OpenAI-compatible endpoint'], ['mistral', 'Mistral'], ['azure-openai', 'Azure OpenAI'], ['bedrock', 'Amazon Bedrock'], ['openai-agents-sdk', 'the OpenAI Agents SDK']]) {
  ai(`agent-${n}`, 'python-rtc', `Voice agent whose replies come from ${v}.`);
}
for (const [n, v] of [['cartesia', 'Cartesia'], ['azure-tts', 'Azure neural voices'], ['openai-tts', 'OpenAI text-to-speech'], ['elevenlabs', 'ElevenLabs']]) {
  ai(`voice-${n}`, 'python-rtc', `Give an agent a voice with ${v}.`);
}
for (const [n, s, b] of [
  ['meeting-action-items', 'python-rtc', 'Pull action items from a meeting transcript.'],
  ['call-sentiment', 'python-rtc', 'Track the tone of a support call from its transcript.'],
  ['sales-call-coach', 'python-rtc', 'Private hints for a salesperson during a call, sent as messages only to them.'],
  ['ai-notetaker-go', 'go-rtc', 'Notetaker participant in Go that records audio and writes notes.'],
  ['translate-captions', 'python-rtc', 'Translate live captions into the viewer\'s language.'],
  ['ai-receptionist', 'python-rtc', 'AI receptionist that greets callers and routes them to the right room.'],
  ['vision-describe', 'python-rtc', 'Describe what the camera sees for accessibility.'],
  ['ai-game-master', 'python-rtc', 'Voice game master for a tabletop game.'],
  ['ai-japanese-tutor', 'python-rtc', 'AI Japanese conversation tutor.'],
  ['ai-interview-screener', 'python-rtc', 'First-round screening interview by an AI with a summary for the recruiter.'],
  ['voice-survey', 'python-rtc', 'Voice survey that asks questions and stores answers.'],
  ['ai-icebreaker', 'python-rtc', 'Icebreaker prompts sent to a random chat pair as messages.'],
  ['ai-quiz-host', 'python-rtc', 'AI quiz host for a live show.'],
  ['rag-voice-agent', 'python-rtc', 'Voice agent that answers from your documents.'],
  ['function-calling-agent', 'python-rtc', 'Voice agent that calls your functions (look up an order, book a slot).'],
  ['langchain-agent', 'python-rtc', 'LangChain agent behind a voice participant.'],
  ['vercel-ai-sdk-chat', 'nextjs', 'Chat assistant built with the Vercel AI SDK that posts into the room as messages.'],
  ['summarize-to-slack', 'python-rtc', 'Post a meeting summary to Slack when the room finishes.'],
  ['highlights-from-recording', 'python-rtc', 'Find highlights in recorded tracks and cut clips.'],
]) ai(n, s, b);

// Integrations.
const ig = (name, stack, brief, opts) => add('integration', name, stack, brief, opts);
ig('supabase', 'nextjs', 'Supabase Auth users join video rooms; the token route checks the Supabase session.');
ig('line-liff', 'nextjs', 'Video consultation inside a LINE Mini App (LIFF).');
ig('firebase-flutter', 'flutter', 'Firebase Authentication with a Flutter video call; a Cloud Function mints tokens.');
ig('stripe-metered', 'node', 'Bill per minute with Stripe usage-based billing from participant webhooks.');
ig('bubble-plugin', 'nocode', 'A Bubble plugin element for video calls.');
ig('flutterflow', 'nocode', 'FlutterFlow custom widget for video calls.');
ig('n8n-zapier', 'nocode', 'Send purpleUMe webhooks into n8n or Zapier workflows.');
ig('chat-bots', 'bot', 'Slack and Discord bots that create a room and post the link.');
ig('webflow-embed', 'vanilla', 'Embed a video room in Webflow, Framer or STUDIO.');
ig('cal-booking', 'nextjs', 'Create a room for each Cal.com booking.');
ig('auth0', 'nextjs', 'Auth0 login before joining a room.');
ig('clerk', 'nextjs', 'Clerk users and organizations decide who can join.');
ig('authjs', 'nextjs', 'Auth.js (NextAuth) session check in the token route.');
ig('firebase-web', 'react', 'Firebase Authentication on the web with a Cloud Function minting tokens.');
ig('cognito', 'node', 'Amazon Cognito users mint tokens through API Gateway and Lambda.');
ig('keycloak', 'express', 'Keycloak (OIDC) login before joining.');
ig('stripe-connect', 'nextjs', 'Marketplace payouts to hosts with Stripe Connect for paid calls.');
ig('stripe-subscriptions', 'nextjs', 'Subscription members get access to live rooms.');
ig('paypal', 'nextjs', 'Pay with PayPal before a paid session.');
ig('lemon-squeezy', 'nextjs', 'Sell access to live sessions with Lemon Squeezy.');
ig('calendly', 'node', 'Create rooms from Calendly webhooks.');
ig('google-calendar', 'node', 'Put a room link in Google Calendar events.');
ig('shopify-live', 'node', 'Live video shopping on a Shopify store.');
ig('strapi', 'node', 'Manage rooms and schedules in Strapi.');
ig('ghost', 'node', 'Members-only live sessions for a Ghost publication.');
ig('telegram-mini-app', 'react', 'Video calls in a Telegram Mini App.');
ig('sms-invites', 'node', 'Invite participants by SMS with a join link.');
ig('email-invites', 'node', 'Invite participants by email with a join link.');
ig('posthog', 'react', 'Send call events to PostHog product analytics.');
ig('bigquery-usage', 'node', 'Export purpleUMe usage to BigQuery.');
ig('google-sheets-usage', 'node', 'Write daily usage to Google Sheets.');
ig('aws-lambda', 'aws-lambda', 'Token endpoint on AWS Lambda.');
ig('cloud-run', 'cloud-run', 'Token and webhook service on Google Cloud Run.');
ig('durable-objects', 'cloudflare-workers', 'Matching queue for random chat in Cloudflare Durable Objects.');
ig('retool', 'nocode', 'A Retool admin panel for rooms, participants and moderation.');
ig('make-com', 'nocode', 'Make (Integromat) scenarios from purpleUMe webhooks.');
ig('hubspot', 'node', 'Log video calls to HubSpot contacts.');
ig('salesforce', 'node', 'Log video calls to Salesforce.');
ig('notion', 'node', 'Write call notes to a Notion database.');

// Media, IoT and broadcast.
const md = (name, stack, brief, opts) => add('media', name, stack, brief, opts);
md('rtsp-to-browser', 'ffmpeg', 'IP camera RTSP into a room with FFmpeg over WHIP (H.264 Constrained Baseline), watched in the browser.');
md('webrtc-to-hls', 'go-rtc', 'Convert a room to HLS with a Go participant for large audiences on your CDN.');
md('raspberry-pi-camera', 'device', 'Raspberry Pi camera into a room with GStreamer whipsink.');
md('file-to-room', 'ffmpeg', 'Play a video file into a room with FFmpeg over WHIP.');
md('robot-teleop', 'go-rtc', 'Robot teleoperation: camera over WHIP or a Go participant, commands over messages.');
md('s3-recording', 'go-rtc', 'Record tracks with a Go participant and upload them to S3 or R2.');
md('gstreamer-whep', 'gstreamer', 'Play a room on an embedded device with GStreamer over WHEP.');
md('baby-monitor', 'device', 'Baby monitor: Raspberry Pi camera, phone viewer.');
md('jetson-camera', 'device', 'NVIDIA Jetson camera with hardware encoding over WHIP.');
md('drone-video-whip', 'ffmpeg', 'Drone video feed relayed into a room with FFmpeg.');
md('obs-multi-camera', 'obs', 'Several OBS instances as cameras in one room.');
md('ffmpeg-screen-whip', 'ffmpeg', 'Capture a desktop with FFmpeg and send it over WHIP.');
md('gstreamer-whip', 'gstreamer', 'Send a camera or test source with GStreamer whipsink.');
md('hls-to-r2', 'go-rtc', 'Write HLS from a room to Cloudflare R2 and play it anywhere.');
md('recording-composite', 'ffmpeg', 'Combine per-track recordings into one video with FFmpeg.');
md('audio-recording', 'go-rtc', 'Record only the audio of a room, per speaker.');
md('recording-to-mp4', 'ffmpeg', 'Turn recorded tracks into MP4 files.');
md('track-thumbnails', 'go-rtc', 'Grab thumbnails from video tracks for a room list.');
md('wildlife-camera', 'device', 'Outdoor wildlife camera that streams when visitors watch.');
md('construction-camera', 'ffmpeg', 'Construction site cameras for remote inspection.');
md('classroom-camera', 'ffmpeg', 'A fixed classroom camera streamed to remote students.');
md('multi-camera-sports', 'obs', 'Amateur sports with several cameras and a viewer switch.');
md('whep-web-component', 'vanilla', 'A <whep-player> web component for any page.');
md('room-relay', 'go-rtc', 'Relay tracks from one room to another with a Go participant.');
md('room-to-rtmp', 'go-rtc', 'Send a room to YouTube or another RTMP service through FFmpeg.');
md('v4l2-webcam', 'ffmpeg', 'A Linux USB webcam (v4l2) into a room with FFmpeg.');
md('audio-only-radio', 'ffmpeg', 'Internet radio: a mixer sends audio over WHIP, listeners join audio-only.');

// Migration.
const mg = (name, brief) => add('migration', name, 'react', brief);
mg('from-p2p', 'Move from PeerJS or simple-peer (peer-to-peer and your own signaling server) to an SFU.');
mg('from-agora', 'Move an app from Agora: concepts and code side by side.');
mg('from-livekit', 'Move an app from LiveKit: concepts and code side by side.');
mg('from-vonage', 'Move from the Vonage Video API.');
mg('from-twilio-video', 'Move from Twilio Video.');
mg('from-azure-communication-services', 'Move from Azure Communication Services, with a token server in C#.');
mg('from-zoom-sdk', 'Move from the Zoom Video SDK.');
mg('from-daily', 'Move from Daily.');
mg('from-chime', 'Move from the Amazon Chime SDK.');
mg('from-jitsi', 'Move from a self-hosted Jitsi.');
mg('from-mediasoup', 'Move from your own mediasoup SFU.');

// --- related -------------------------------------------------------------------

const EXISTING = new Set(E.filter((e) => e.existing).map((e) => e.name));
function relatedOf(e) {
  const out = new Set();
  if (e.portOf) out.add(e.portOf);
  const byCat = {
    'use-case': ['random-chat', 'live-stage', 'online-class', 'paid-consultation', 'dating-call'],
    framework: ['quickstart', 'nextjs', 'react'],
    recipe: ['quickstart', 'react'],
    server: ['webhooks', 'python-fastapi', 'go'],
    ai: ['python-voice-agent'],
    integration: ['nextjs', 'webhooks'],
    media: ['obs-broadcast', 'whep-viewer', 'go-recorder'],
    migration: ['quickstart', 'react'],
  }[e.category];
  const stackHint = { flutter: 'flutter', 'react-native': 'react-native', expo: 'react-native', php: 'php', laravel: 'php', go: 'go', 'go-rtc': 'go-recorder', python: 'python-fastapi', 'python-rtc': 'python-voice-agent', fastapi: 'python-fastapi', nextjs: 'nextjs', react: 'react', obs: 'obs-broadcast', ffmpeg: 'obs-broadcast', gstreamer: 'whep-viewer', wordpress: 'wordpress-plugin' }[e.stack];
  if (stackHint && stackHint !== e.name) out.add(stackHint);
  for (const n of byCat) if (n !== e.name && out.size < 3) out.add(n);
  return [...out].filter((n) => EXISTING.has(n) || E.some((x) => x.name === n)).slice(0, 4);
}

// --- output --------------------------------------------------------------------

function overviewOf(name) {
  const f = join(OVERVIEWS, `${name}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
}

export function build() {
  const names = new Set();
  for (const e of E) {
    if (names.has(e.name)) throw new Error(`duplicate name ${e.name}`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(e.name)) throw new Error(`bad name ${e.name}`);
    names.add(e.name);
  }
  const verified = readVerified(names);
  const excerpts = new Map();
  const samples = E.map((e) => {
    const ov = overviewOf(e.name);
    const code = e.existing || hasCode(e.name);
    const out = {
      name: e.name,
      category: CATEGORY_OF[e.category] || e.category,
      stack: e.stack,
      stackLabel: STACKS[e.stack].label,
      status: e.existing || hasCode(e.name) ? 'code' : 'overview',
      brief: e.brief,
      deploy: DEPLOY_OVERRIDE[e.name] || deployOf(e.stack, { redis: !!e.redis }),
      related: relatedOf(e),
    };
    if (e.category === 'recipe') {
      out.recipe = true;
      const host = RECIPE_HOST[e.stack];
      if (host && (EXISTING.has(host) || hasCode(host))) out.host = host;
    }
    if (e.portOf) out.portOf = e.portOf;
    if (code) {
      out.path = e.name;
      const ex = excerptOf(e.name);
      if (ex.error) console.warn(`${e.name}: no excerpt (${ex.error})`);
      else {
        out.excerpt = { file: ex.file, lang: ex.lang, start: ex.start, end: ex.end };
        excerpts.set(e.name, ex);
      }
      if (verified[e.name]) out.verified = verified[e.name];
    }
    if (ov) {
      out.title = { en: ov.en.title, ja: ov.ja.title };
      out.summary = { en: ov.en.description, ja: ov.ja.description };
      out.keywords = { en: ov.en.keywords || [], ja: ov.ja.keywords || [] };
    }
    return out;
  });
  for (const [name] of Object.entries(verified)) {
    if (!samples.find((s) => s.name === name && s.path)) throw new Error(`verified.json: ${name} has no code`);
  }
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c.id, samples.filter((s) => s.category === c.id).length]));
  return { catalog: { version: 1, categories: CATEGORIES, counts, total: samples.length, samples }, excerpts };
}

// --- verified ------------------------------------------------------------------
// catalog/verified.json: the examples a person ran against purpleUMe as the
// README says, with the date and how. Only what was really run goes there.

function readVerified(names) {
  const f = join(HERE, 'verified.json');
  if (!existsSync(f)) return {};
  const v = JSON.parse(readFileSync(f, 'utf8'));
  for (const [name, r] of Object.entries(v)) {
    if (!names.has(name)) throw new Error(`verified.json: unknown example ${name}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date || '') || !r.how) throw new Error(`verified.json: ${name} needs date (YYYY-MM-DD) and how`);
  }
  return Object.fromEntries(Object.entries(v).map(([n, r]) => [n, { date: r.date, how: r.how }]));
}

// --- excerpts ------------------------------------------------------------------
// The code shown on the example's page: the lines between a comment
// "purpleume:excerpt start" and "purpleume:excerpt end" (one pair, 5 to 40
// lines, in one file). catalog/excerpts/<name>.json holds the code.

const SKIP_DIRS = new Set(['node_modules', 'vendor', 'dist', 'build', '.next', '.svelte-kit', '.dart_tool', '.react-router', '.nuxt', '.output', 'android', 'ios', 'bin', 'obj', 'test', 'tests', '__pycache__', '.angular']);
const LANG = { '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'jsx', '.ts': 'typescript', '.tsx': 'tsx', '.go': 'go', '.py': 'python', '.php': 'php', '.cs': 'csharp', '.dart': 'dart', '.kt': 'kotlin', '.swift': 'swift', '.sh': 'bash', '.rb': 'ruby', '.ex': 'elixir', '.exs': 'elixir', '.rs': 'rust', '.java': 'java', '.vue': 'vue', '.svelte': 'svelte', '.html': 'javascript' };
const MARK = /purpleume:excerpt (start|end)\b/;

function* sourceFiles(dir, rel = '') {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.venv') || (name.startsWith('.') && name !== '.')) continue;
    const full = join(dir, name);
    const r = rel ? `${rel}/${name}` : name;
    if (statSync(full).isDirectory()) {
      if (!SKIP_DIRS.has(name)) yield* sourceFiles(full, r);
    } else if (LANG[extname(name)]) yield [full, r];
  }
}

export function excerptOf(name) {
  const found = [];
  for (const [full, rel] of sourceFiles(join(HERE, '..', name))) {
    const lines = readFileSync(full, 'utf8').split(/\r?\n/);
    lines.forEach((l, i) => { const m = l.match(MARK); if (m) found.push({ rel, line: i + 1, kind: m[1], lines }); });
  }
  if (found.length === 0) return { error: 'no purpleume:excerpt marks' };
  if (found.length !== 2 || found[0].kind !== 'start' || found[1].kind !== 'end' || found[0].rel !== found[1].rel) {
    return { error: `the marks must be one start and one end in one file (${found.map((f) => `${f.rel}:${f.line} ${f.kind}`).join(', ')})` };
  }
  const [a, b] = found;
  // Blank lines at either end are dropped (gofmt wants one before a comment
  // that follows a function).
  let from = a.line;
  let to = b.line - 1;
  while (from < to && !a.lines[from].trim()) from++;
  while (to > from && !a.lines[to - 1].trim()) to--;
  const body = a.lines.slice(from, to);
  if (body.length < 5 || body.length > 40) return { error: `${body.length} lines between the marks (5 to 40)` };
  const indent = Math.min(...body.filter((l) => l.trim()).map((l) => l.match(/^[ \t]*/)[0].length));
  return { file: a.rel, lang: LANG[extname(a.rel)], start: from + 1, end: to, code: body.map((l) => l.slice(indent)).join('\n') + '\n' };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === join(process.argv[1]).replace(/\//g, '\\') || process.argv[1]?.endsWith('catalog/build.mjs') || process.argv[1]?.endsWith('catalog\\build.mjs');
if (isMain) {
  const { catalog, excerpts } = build();
  const json = JSON.stringify(catalog, null, 2) + '\n';
  const files = new Map([[join(HERE, 'samples.json'), json]]);
  for (const [name, ex] of excerpts) files.set(join(HERE, 'excerpts', `${name}.json`), JSON.stringify({ name, ...ex }, null, 2) + '\n');
  const exDir = join(HERE, 'excerpts');
  const stale = existsSync(exDir) ? readdirSync(exDir).filter((f) => !excerpts.has(f.replace(/\.json$/, ''))) : [];
  if (process.argv.includes('--check')) {
    const bad = [...files].filter(([f, c]) => !existsSync(f) || readFileSync(f, 'utf8') !== c).map(([f]) => f);
    if (bad.length || stale.length) {
      console.error(`catalog is out of date (${[...bad, ...stale].join(', ')}): run node catalog/build.mjs`);
      process.exit(1);
    }
    console.log('catalog/samples.json and catalog/excerpts are up to date');
  } else {
    mkdirSync(exDir, { recursive: true });
    for (const f of stale) rmSync(join(exDir, f));
    for (const [f, c] of files) writeFileSync(f, c);
    const withCode = catalog.samples.filter((s) => s.path);
    console.log(`catalog: ${catalog.total} samples`, catalog.counts, `code ${withCode.length}, excerpt ${excerpts.size}, verified ${withCode.filter((s) => s.verified).length}`);
  }
}
