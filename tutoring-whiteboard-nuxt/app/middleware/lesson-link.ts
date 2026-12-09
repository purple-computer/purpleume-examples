// /lesson needs a lesson link in the hash (#lesson=...). Without one, or with
// a malformed one, go back to the start page. This runs in the browser only
// (/lesson has ssr: false in nuxt.config.ts): the server never sees the hash.
// The server checks the signature and the expiry when the page asks for a token.
export default defineNuxtRouteMiddleware((to) => {
  if (!linkFromHash(to.hash)) return navigateTo('/');
});
