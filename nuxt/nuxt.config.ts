// https://nuxt.com/docs/api/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  css: ['~/assets/main.css'],
  // Private: read on the server only, never sent to the page. Nothing goes
  // under `public`, whose values (and NUXT_PUBLIC_* variables) reach the
  // browser. Set them as NUXT_PURPLEUME_API_SECRET, or as PURPLEUME_API_SECRET
  // like the other examples (server/utils/purpleume.ts reads both).
  runtimeConfig: {
    purpleumeApiSecret: '',
    purpleumeWebhookSecret: '',
  },
  devtools: { enabled: false },
});
