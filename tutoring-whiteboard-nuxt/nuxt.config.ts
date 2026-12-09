// https://nuxt.com/docs/api/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  css: ['~/assets/main.css'],
  app: { head: { title: 'Tutoring with a shared whiteboard' } },
  // Private: read on the server only, never sent to the page. Nothing goes
  // under `public`, whose values (and NUXT_PUBLIC_* variables) reach the
  // browser. Set them as PURPLEUME_API_SECRET and TUTOR_PASSCODE like the
  // other examples (server/utils/tutoring.ts reads both names).
  runtimeConfig: {
    purpleumeApiSecret: '',
    tutorPasscode: '',
  },
  // The lesson link is in the URL fragment (#lesson=...), which the browser
  // sends to no server, so /lesson is rendered in the browser only.
  routeRules: {
    '/lesson': { ssr: false },
  },
  devtools: { enabled: false },
});
