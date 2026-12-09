// https://nuxt.com/docs/api/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  css: ['~/assets/main.css'],
  // Private: read on the server only, never sent to the page. Nothing goes
  // under `public`, whose values (and NUXT_PUBLIC_* variables) reach the
  // browser. Set them in the environment under the names in .env.example
  // (PURPLEUME_API_SECRET, STRIPE_SECRET_KEY, ...); server/utils/fortune.ts
  // reads those names when a value here is empty.
  runtimeConfig: {
    purpleumeApiSecret: '',
    purpleumeWebhookSecret: '',
    consultantPasscode: '',
    pricePerMinute: '',
    currency: '',
    stripeSecretKey: '',
    stripeWebhookSecret: '',
    stripeApiBase: '',
    cronSecret: '',
  },
  devtools: { enabled: false },
});
